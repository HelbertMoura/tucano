# Voz
> Dar uma voz aos agentes com o ElevenLabs: responder com áudio no WhatsApp, atender quem liga e ligar para contatos, com limites e custos.

## Como ligar
1. Em **Conectores › Vozes** (Connectors › Voices), cole uma chave do ElevenLabs. Ela precisa de acesso a Text to Speech, Voices e ElevenAgents. Só admin mexe.
2. Escolha a voz de cada agente ali mesmo, ou na página dele, em **Canais › Voz**. Dá para buscar na **Biblioteca** do ElevenLabs, no idioma do Tucano, ou **Na sua conta**, onde ficam as vozes clonadas, e ouvir antes. As da biblioteca precisam de um plano pago do ElevenLabs.

O uso é cobrado na conta do ElevenLabs, não no Tucano.

## Áudio no WhatsApp
Um agente com voz responde com áudio a quem manda áudio. Você também pode pedir: "manda em áudio pra Ana". Quando o envio pede aprovação, o pedido mostra o texto, e o áudio só é feito depois do seu ok. Até 1.200 caracteres.

## Ligações (experimental)
Só em número conectado por **QR code**, na tela dele em **Configurações › Celular › WhatsApp**:
- **Atender quem liga**: atende o agente que já responde naquela conversa. Antes toca no seu celular por alguns segundos; se você atender, a ligação é sua.
- **Ligar para contatos**: o agente pede, diz o motivo, e cada ligação espera a sua aprovação.
- **Minutos por ligação** e **por dia**.
- **Consultar a wiki na ligação**: vem desligado. Ligado, ele responde na hora com o que lê na wiki, sem você ver antes.

Quem decide as respostas numa ligação é um modelo rápido que vem no ElevenLabs, sem outra chave: você escolhe entre Gemini, Claude e GPT em **Conectores › Vozes**. Ele recebe as instruções do agente e as últimas mensagens daquela conversa.

Durante a ligação o agente só conversa e anota: não envia nem muda nada. Quando ela acaba, o que foi dito aparece na conversa privada dele com o dono, e ele faz o que ficou combinado, com as aprovações de sempre.

Grupos e ligações de vídeo tocam só no celular. Uma ligação por vez em cada número.

## Quando dá errado
- **Não atendeu**: confira se o agente tem voz, se ele tem **Ler e responder** naquela conversa e se os minutos do dia não acabaram. Se você respondeu a pessoa pelo celular há pouco, ele também fica quieto.
- **Créditos ou chave**: o aviso aparece em **Conectores › Vozes**.
- **Ligação sem som**: o WhatsApp não oferece isso oficialmente e pode falhar. O Tucano encerra sozinho, e o agente pode escrever para a pessoa.
