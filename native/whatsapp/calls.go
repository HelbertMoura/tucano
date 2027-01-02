package main

// Voice calls of a linked number, over meowcaller (native/whatsapp/meowcaller): a call that arrives is
// reported, answered or hung up when the core asks, and its sound goes both ways as 16 kHz mono PCM in the
// protocol. Who answers, what is said and for how long are the core's. Only one-to-one audio calls: a group
// or video call is left to ring on the phone as if this program weren't there.
//
// With calls off (the default) none of this is installed: the connection is the one it always was.

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"io"
	"math"
	"sync"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"

	"github.com/eduwxyz/tucano/native/whatsapp/meowcaller"
)

const (
	callTimeout  = 30 * time.Second
	drainMax     = 20 * time.Second               // how long a hang-up waits for what is still being said
	speechMax    = 5 * 60 * meowcaller.SampleRate // samples waiting to be played: past this, something is wrong
	bytesPerS16  = 2
	maxAudioPart = 2 * 1024 * 1024
)

type CallEvent struct {
	Event string `json:"event"` // "call"
	Call  string `json:"call"`
	Chat  string `json:"chat"`
	Phone string `json:"phone,omitempty"`
	At    int64  `json:"at"`
}

type CallStateEvent struct {
	Event  string `json:"event"` // "call_state"
	Call   string `json:"call"`
	State  string `json:"state"` // ringing | active | ended
	Reason string `json:"reason,omitempty"`
}

type CallAudioEvent struct {
	Event string `json:"event"` // "call_audio"
	Call  string `json:"call"`
	PCM   string `json:"pcm"`
}

// oneCall is what this file uses of a meowcaller call (tests hand in a fake).
type oneCall interface {
	ID() string
	Answer() error
	Hangup() error
}

// speech is what the agent is saying: PCM the core hands over faster than it is heard. It never ends by
// itself: with nothing waiting, the call carries silence.
type speech struct {
	mu     sync.Mutex
	queue  []float32
	closed bool
}

func (s *speech) add(pcm []float32) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || len(s.queue)+len(pcm) > speechMax {
		return false
	}
	s.queue = append(s.queue, pcm...)
	return true
}

func (s *speech) clear() {
	s.mu.Lock()
	s.queue = nil
	s.mu.Unlock()
}

func (s *speech) waiting() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.queue)
}

func (s *speech) ReadFrame() ([]float32, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return nil, io.EOF
	}
	if len(s.queue) == 0 {
		return nil, nil
	}
	frame := make([]float32, meowcaller.FrameSamples)
	n := copy(frame, s.queue)
	s.queue = s.queue[n:]
	return frame, nil
}

func (s *speech) Close() error {
	s.mu.Lock()
	s.closed, s.queue = true, nil
	s.mu.Unlock()
	return nil
}

func toPCM(frame []float32) []byte {
	out := make([]byte, len(frame)*bytesPerS16)
	for i, f := range frame {
		v := math.Max(-1, math.Min(1, float64(f)))
		binary.LittleEndian.PutUint16(out[i*bytesPerS16:], uint16(int16(v*32767)))
	}
	return out
}

func fromPCM(raw []byte) []float32 {
	out := make([]float32, len(raw)/bytesPerS16)
	for i := range out {
		out[i] = float32(int16(binary.LittleEndian.Uint16(raw[i*bytesPerS16:]))) / 32768
	}
	return out
}

type heldCall struct {
	call   oneCall
	say    *speech
	joined bool // answered here, or placed from here: hanging up ends it. Another one still rings on the phone
}

// callBook: the calls of one connection; a new connection has a new one. `emit` writes an event.
type callBook struct {
	emit   func(any)
	client *meowcaller.Client

	mu    sync.Mutex
	calls map[string]*heldCall
}

func newCallBook(emit func(any)) *callBook {
	return &callBook{emit: emit, calls: map[string]*heldCall{}}
}

// wanted: the calls this program takes part in. Anything else stays as it is without it.
func wanted(o meowcaller.IncomingOffer) bool { return !o.Group && !o.Video }

// openCalls hooks the calls of cli, which must not be connected yet. chatOf names who is calling. It is nil
// when this whatsmeow leaves no way in.
func openCalls(cli *whatsmeow.Client, emit func(any), chatOf func(types.JID) types.JID, warn func(string, ...any)) *callBook {
	client := meowcaller.NewClient(cli, meowcaller.WithOfferGate(wanted))
	if err := client.HookError(); err != nil {
		warn("calls are not available with this whatsmeow: %v", err)
		return nil
	}
	b := newCallBook(emit)
	b.client = client
	client.OnIncomingCall(func(c *meowcaller.Call) {
		chat := chatOf(c.Peer())
		b.hold(c, false)
		b.emit(CallEvent{Event: "call", Call: c.ID(), Chat: chat.String(), Phone: phoneOf(chat), At: time.Now().UnixMilli()})
	})
	return b
}

// hold keeps a call and wires its sound and its states to the protocol.
func (b *callBook) hold(c *meowcaller.Call, joined bool) {
	say := b.keep(c, joined)
	id := c.ID()
	c.Play(say)
	c.Receive(meowcaller.SinkFunc(func(frame []float32) { b.heard(id, frame) }))
	c.OnStateChange(func(p meowcaller.CallPhase) {
		if p == meowcaller.CallPhaseActive {
			b.emit(CallStateEvent{Event: "call_state", Call: id, State: "active"})
		}
	})
	c.OnEnd(func(reason string) { b.ended(id, reason) })
}

func (b *callBook) keep(c oneCall, joined bool) *speech {
	say := &speech{}
	b.mu.Lock()
	b.calls[c.ID()] = &heldCall{call: c, say: say, joined: joined}
	b.mu.Unlock()
	return say
}

func (b *callBook) heard(id string, frame []float32) {
	b.emit(CallAudioEvent{Event: "call_audio", Call: id, PCM: base64.StdEncoding.EncodeToString(toPCM(frame))})
}

// ended is said once per call, whoever ended it.
func (b *callBook) ended(id, reason string) {
	b.mu.Lock()
	h := b.calls[id]
	delete(b.calls, id)
	b.mu.Unlock()
	if h == nil {
		return
	}
	_ = h.say.Close()
	b.emit(CallStateEvent{Event: "call_state", Call: id, State: "ended", Reason: reason})
}

func (b *callBook) join(id string) {
	b.mu.Lock()
	if h := b.calls[id]; h != nil {
		h.joined = true
	}
	b.mu.Unlock()
}

func (b *callBook) get(id string) (*heldCall, *ProtoError) {
	if b == nil {
		return nil, perr(codeFailed, "calls are off on this number")
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	h := b.calls[id]
	if h == nil {
		return nil, perr(codeNotFound, "that call is over")
	}
	return h, nil
}

// drop ends every call (the connection is going away).
func (b *callBook) drop() {
	if b == nil {
		return
	}
	b.mu.Lock()
	all := make([]heldCall, 0, len(b.calls))
	for _, h := range b.calls {
		all = append(all, *h)
	}
	b.mu.Unlock()
	for _, h := range all {
		b.ended(h.call.ID(), "connection")
		if h.joined {
			_ = h.call.Hangup() // tells the other side when it still can
		}
	}
}

// hangup ends a call; drain waits for what is still being said first.
func (b *callBook) hangup(ctx context.Context, h *heldCall, drain bool) error {
	if drain {
		limit := time.NewTimer(drainMax)
		defer limit.Stop()
		tick := time.NewTicker(60 * time.Millisecond)
		defer tick.Stop()
	wait:
		for h.say.waiting() > 0 {
			select {
			case <-tick.C:
			case <-limit.C:
				break wait
			case <-ctx.Done():
				break wait
			}
		}
		time.Sleep(300 * time.Millisecond) // the last frames are still on their way to the other side
	}
	err := h.call.Hangup()
	b.ended(h.call.ID(), "hangup")
	return err
}

// ---------- the commands ----------

func registerCalls(srv *Server, s *Session) {
	type onCall struct {
		Call string `json:"call"`
	}
	srv.Handle("call_answer", func(_ context.Context, raw json.RawMessage) (any, error) {
		p, err := decode[onCall](raw)
		if err != nil {
			return nil, err
		}
		h, pe := s.book().get(p.Call)
		if pe != nil {
			return nil, pe
		}
		if err := h.call.Answer(); err != nil {
			return nil, perr(codeFailed, "could not answer the call: %v", err)
		}
		s.book().join(p.Call)
		return nil, nil
	})
	srv.Handle("call_hangup", func(ctx context.Context, raw json.RawMessage) (any, error) {
		p, err := decode[struct {
			Call  string `json:"call"`
			Drain bool   `json:"drain"`
		}](raw)
		if err != nil {
			return nil, err
		}
		h, pe := s.book().get(p.Call)
		if pe != nil {
			return nil, pe
		}
		if err := s.book().hangup(ctx, h, p.Drain); err != nil {
			return nil, perr(codeFailed, "could not tell WhatsApp the call ended: %v", err)
		}
		return nil, nil
	})
	srv.Handle("call_say", func(_ context.Context, raw json.RawMessage) (any, error) {
		p, err := decode[struct {
			Call string `json:"call"`
			PCM  string `json:"pcm"`
		}](raw)
		if err != nil {
			return nil, err
		}
		h, pe := s.book().get(p.Call)
		if pe != nil {
			return nil, pe
		}
		pcm, derr := base64.StdEncoding.DecodeString(p.PCM)
		if derr != nil || len(pcm) > maxAudioPart {
			return nil, perr(codeBadRequest, "pcm must be base64 16-bit mono 16 kHz audio")
		}
		if !h.say.add(fromPCM(pcm)) {
			return nil, perr(codeTooLarge, "too much audio is waiting to be played")
		}
		return nil, nil
	})
	srv.Handle("call_hush", func(_ context.Context, raw json.RawMessage) (any, error) {
		p, err := decode[onCall](raw)
		if err != nil {
			return nil, err
		}
		h, pe := s.book().get(p.Call)
		if pe != nil {
			return nil, pe
		}
		h.say.clear()
		return nil, nil
	})
	srv.Handle("call_place", func(ctx context.Context, raw json.RawMessage) (any, error) {
		p, err := decode[struct {
			Chat string `json:"chat"`
		}](raw)
		if err != nil {
			return nil, err
		}
		chat, pe := parseChat(p.Chat)
		if pe != nil {
			return nil, pe
		}
		if !isPerson(chat) {
			return nil, perr(codeUnsupportedChat, "only a person can be called")
		}
		if _, err := s.live(); err != nil {
			return nil, err
		}
		book := s.book()
		if book == nil {
			return nil, perr(codeFailed, "calls are off on this number")
		}
		ctx, cancel := context.WithTimeout(ctx, callTimeout)
		defer cancel()
		c, err := book.client.Call(ctx, chat.String())
		if err != nil {
			return nil, perr(codeFailed, "could not place the call: %v", err)
		}
		book.hold(c, true)
		// It may have ended (a refusal) before anyone was listening.
		if c.State() == meowcaller.CallPhaseEnded {
			book.ended(c.ID(), "ended")
		}
		return map[string]string{"call": c.ID()}, nil
	})
}
