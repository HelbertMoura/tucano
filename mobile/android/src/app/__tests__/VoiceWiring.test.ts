import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { Agent, Approval, Conversation } from '../../core/Models'
import {
  classifyApprovalRisk,
  deriveVoiceContext,
  resolveVoiceAgent,
  sanitizeSpeechReply,
  suggestVoiceRecipient,
} from '../VoiceWiring'

const wiringPath = join(import.meta.dirname, '..', 'VoiceWiring.ts')

const nina = Agent.decode({ id: 'a-nina', name: 'Nina', handle: 'nina', color: 'amber', entry: true })
const bruno = Agent.decode({ id: 'a-bruno', name: 'Bruno', handle: 'bruno', color: 'indigo' })
const joao = Agent.decode({ id: 'a-joao', name: 'João Silva', handle: 'joao', color: 'teal' })
const tuca = Agent.decode({ id: 'a-tuca', name: 'Tuca', handle: 'tuca', kind: 'tuca', color: 'sky' })
const archived = Agent.decode({ id: 'a-old', name: 'Antigo', handle: 'antigo', archived: true })

describe('VoiceWiring pure helpers', () => {
  test('VoiceWiring.ts stays free of React, React Native, and Expo imports', () => {
    const src = readFileSync(wiringPath, 'utf8')
    expect(src).not.toMatch(/from\s+['"](?:react|react-native|expo)/)
  })

  test('deriveVoiceContext maps pinned and recent DMs to active team agent IDs in order', () => {
    const team = [nina, bruno, joao]
    const recentConversations = [
      new Conversation({ id: 'c-chan', kind: 'channel', name: 'geral' }),
      new Conversation({ id: 'c-tuca', kind: 'dm', name: tuca.id }),
      new Conversation({ id: 'c-old', kind: 'dm', name: archived.id }),
      new Conversation({ id: 'c-joao', kind: 'dm', name: joao.id }),
      new Conversation({ id: 'c-nina-1', kind: 'dm', name: nina.id }),
      new Conversation({ id: 'c-nina-dup', kind: 'dm', name: nina.id }),
      new Conversation({ id: 'c-bruno', kind: 'dm', name: bruno.id }),
    ]
    const chatPins = new Set<string>(['c-chan', 'c-bruno', 'c-nina-1'])

    const ctx = deriveVoiceContext(chatPins, recentConversations, team)

    expect(ctx.pinnedIds).toEqual([nina.id, bruno.id])
    expect(ctx.recentAgentIds).toEqual([joao.id, nina.id, bruno.id])
  })

  test('suggestVoiceRecipient returns match + cleaned prompt only for non-fallback matches', () => {
    const roster = [nina, bruno, joao]

    const matched = suggestVoiceRecipient('Nina, escreve o post de sexta', roster)
    expect(matched).toEqual({
      agentId: nina.id,
      cleanedText: 'Escreve o post de sexta',
    })

    const ana1 = Agent.decode({ id: 'ana-1', name: 'Ana Paula', handle: 'ana-paula', color: 'rose' })
    const ana2 = Agent.decode({ id: 'ana-2', name: 'Ana Maria', handle: 'ana-maria', color: 'sky' })
    const tieBroken = suggestVoiceRecipient('Ana, prepara o resumo', [ana1, ana2], {
      pinnedIds: [ana2.id],
    })
    expect(tieBroken).toEqual({
      agentId: ana2.id,
      cleanedText: 'Prepara o resumo',
    })

    const fallback = suggestVoiceRecipient('escreve o post de sexta', roster)
    expect(fallback).toBeNull()

    expect(suggestVoiceRecipient('Nina, oi', [])).toBeNull()
  })

  test('resolveVoiceAgent resolves by id, handle, case-insensitive name, and folded name', () => {
    const roster = [nina, bruno, joao, archived]

    expect(resolveVoiceAgent('a-bruno', roster)?.id).toBe(bruno.id)
    expect(resolveVoiceAgent('@NINA', roster)?.id).toBe(nina.id)
    expect(resolveVoiceAgent('joao silva', roster)?.id).toBe(joao.id)
    expect(resolveVoiceAgent('Antigo', roster)).toBeNull()
    expect(resolveVoiceAgent('   ', roster)).toBeNull()
    expect(resolveVoiceAgent(null, roster)).toBeNull()
  })

  test('sanitizeSpeechReply strips markdown and redacts secrets in PT-BR and EN', () => {
    const ptReply = '## Resumo\nVeja **isso** com token=abcd1234efgh5678 em https://tucano.sh/docs'
    const ptSanitized = sanitizeSpeechReply(ptReply, false)
    expect(ptSanitized).not.toContain('**')
    expect(ptSanitized).not.toContain('##')
    expect(ptSanitized).not.toContain('abcd1234efgh5678')
    expect(ptSanitized).toContain('um dado sensível oculto')
    expect(ptSanitized).toContain('um link')

    const enReply = 'Check `config` with Bearer my_secret_bearer_token_12345'
    const enSanitized = sanitizeSpeechReply(enReply, true)
    expect(enSanitized).not.toContain('`')
    expect(enSanitized).not.toContain('my_secret_bearer_token_12345')
    expect(enSanitized).toContain('a hidden sensitive credential')

    expect(sanitizeSpeechReply('   \n\t  ', false)).toBe('')
  })

  test('classifyApprovalRisk enforces VoiceApprovalGuard across low, medium, and high risk', () => {
    const low = new Approval({
      id: 'ap-1',
      tool: 'list_files',
      why: 'Listar arquivos do projeto',
      highRisk: false,
    })
    const lowResult = classifyApprovalRisk(low)
    expect(lowResult.risk).toBe('low')
    expect(lowResult.requiresManualConfirmation).toBe(false)
    expect(lowResult.isHighRisk).toBe(false)
    expect(lowResult.allowVoiceAutoApprove).toBe(false)
    expect(lowResult.decision.confirmation).toBe('previewAndTap')
    expect(lowResult.decision.allowAlways).toBe(true)

    const lowVoice = classifyApprovalRisk(low, true)
    expect(lowVoice.allowVoiceAutoApprove).toBe(false)
    expect(lowVoice.decision.allowAlways).toBe(false)

    const medium = new Approval({
      id: 'ap-2',
      tool: 'gmail_send_email',
      why: 'Enviar resumo para o cliente',
      highRisk: false,
    })
    const mediumResult = classifyApprovalRisk(medium)
    expect(mediumResult.risk).toBe('medium')
    expect(mediumResult.requiresManualConfirmation).toBe(true)
    expect(mediumResult.isHighRisk).toBe(false)
    expect(mediumResult.allowVoiceAutoApprove).toBe(false)
    expect(mediumResult.decision.confirmation).toBe('holdToApprove')

    const high = new Approval({
      id: 'ap-3',
      tool: 'composio_proxy_execute',
      why: 'Executar comando remoto',
      highRisk: false,
    })
    const highResult = classifyApprovalRisk(high)
    expect(highResult.risk).toBe('highRisk')
    expect(highResult.requiresManualConfirmation).toBe(true)
    expect(highResult.isHighRisk).toBe(true)
    expect(highResult.allowVoiceAutoApprove).toBe(false)
    expect(highResult.decision.allowAlways).toBe(false)
    expect(highResult.decision.confirmation).toBe('holdAndBiometric')

    const serverHigh = new Approval({
      id: 'ap-4',
      tool: 'custom_tool',
      why: 'Ação marcada pelo servidor',
      highRisk: true,
    })
    const serverHighResult = classifyApprovalRisk(serverHigh)
    expect(serverHighResult.isHighRisk).toBe(true)
    expect(serverHighResult.requiresManualConfirmation).toBe(true)
    expect(serverHighResult.allowVoiceAutoApprove).toBe(false)
    expect(serverHighResult.decision.allowAlways).toBe(false)
  })
})
