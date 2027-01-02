package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	waLog "go.mau.fi/whatsmeow/util/log"

	"github.com/eduwxyz/tucano/native/whatsapp/meowcaller"
)

type fakeCall struct {
	id       string
	answered bool
	hungUp   int
}

func (c *fakeCall) ID() string    { return c.id }
func (c *fakeCall) Answer() error { c.answered = true; return nil }
func (c *fakeCall) Hangup() error { c.hungUp++; return nil }

func testBook() (*callBook, *[]any) {
	var said []any
	return newCallBook(func(v any) { said = append(said, v) }), &said
}

// The hook into whatsmeow is by reflection: an update that closes it is caught here, not on someone's phone.
func TestCallsHookIntoThisWhatsmeow(t *testing.T) {
	cli := whatsmeow.NewClient(&store.Device{}, waLog.Noop)
	b := openCalls(cli, func(any) {}, func(j types.JID) types.JID { return j }, t.Errorf)
	if b == nil {
		t.Fatal("meowcaller can't hook into this whatsmeow: see scripts/meowcaller.mjs")
	}
}

func TestOnlyOneToOneAudioCalls(t *testing.T) {
	for _, o := range []meowcaller.IncomingOffer{{Group: true}, {Video: true}} {
		if wanted(o) {
			t.Errorf("%+v must be left to the phone", o)
		}
	}
	if !wanted(meowcaller.IncomingOffer{}) {
		t.Error("an audio call is taken")
	}
}

func TestSpeechIsCutInFramesAndGoesSilent(t *testing.T) {
	s := &speech{}
	if f, err := s.ReadFrame(); f != nil || err != nil {
		t.Fatalf("with nothing to say it is silent, not over: %v %v", f, err)
	}
	s.add(make([]float32, meowcaller.FrameSamples+10))
	for i := 0; i < 2; i++ {
		if f, _ := s.ReadFrame(); len(f) != meowcaller.FrameSamples {
			t.Fatalf("frame %d has %d samples", i, len(f))
		}
	}
	if s.waiting() != 0 {
		t.Fatal("all was read")
	}
	s.add(make([]float32, 5000))
	s.clear()
	if f, _ := s.ReadFrame(); f != nil {
		t.Fatal("hushed: nothing of it is left")
	}
	if s.add(make([]float32, speechMax+1)) {
		t.Fatal("a flood is refused")
	}
	_ = s.Close()
	if s.add([]float32{1}) {
		t.Fatal("nothing is said after the end")
	}
}

func TestPCMRoundTrip(t *testing.T) {
	in := []float32{0, 0.5, -0.5, 1, -1, 2, -2}
	out := fromPCM(toPCM(in))
	want := []float32{0, 0.5, -0.5, 1, -1, 1, -1}
	for i := range want {
		if d := out[i] - want[i]; d > 0.001 || d < -0.001 {
			t.Errorf("%d: %v, want %v", i, out[i], want[i])
		}
	}
}

func TestACallEndsOnce(t *testing.T) {
	b, said := testBook()
	c := &fakeCall{id: "A"}
	b.keep(c, true)
	h, _ := b.get("A")
	if err := b.hangup(context.Background(), h, false); err != nil {
		t.Fatal(err)
	}
	b.ended("A", "again")
	if c.hungUp != 1 || len(*said) != 1 {
		t.Fatalf("hung up %d times, said %v", c.hungUp, *said)
	}
	if _, err := b.get("A"); err == nil || err.Code != codeNotFound {
		t.Fatalf("a call that is over: %v", err)
	}
}

func TestHangupWaitsForTheLastWords(t *testing.T) {
	b, _ := testBook()
	say := b.keep(&fakeCall{id: "A"}, true)
	say.add(make([]float32, 3*meowcaller.FrameSamples))
	go func() {
		for say.waiting() > 0 {
			time.Sleep(20 * time.Millisecond)
			_, _ = say.ReadFrame()
		}
	}()
	h, _ := b.get("A")
	_ = b.hangup(context.Background(), h, true)
	if say.waiting() != 0 {
		t.Fatal("cut in the middle")
	}
}

// The connection goes: a call in progress is ended, one still ringing goes on ringing on the phone.
func TestDropLeavesARingingCallToThePhone(t *testing.T) {
	b, said := testBook()
	ringing, talking := &fakeCall{id: "A"}, &fakeCall{id: "B"}
	b.keep(ringing, false)
	b.keep(talking, false)
	b.join("B")
	b.drop()
	if ringing.hungUp != 0 || talking.hungUp != 1 || len(*said) != 2 {
		t.Fatalf("ringing %d, talking %d, said %d", ringing.hungUp, talking.hungUp, len(*said))
	}
	var none *callBook
	none.drop() // calls off
}

func TestCallCommands(t *testing.T) {
	s := &Session{}
	srv := NewServer(nil, waLog.Noop)
	registerCalls(srv, s)
	run := func(line string) Response { return srv.Dispatch(context.Background(), json.RawMessage(line)) }
	if r := run(`{"id":1,"cmd":"call_answer","call":"A"}`); r.OK {
		t.Fatal("calls are off")
	}
	b, _ := testBook()
	s.calls = b
	c := &fakeCall{id: "A"}
	say := b.keep(c, false)
	if r := run(`{"id":1,"cmd":"call_answer","call":"A"}`); !r.OK || !c.answered {
		t.Fatalf("answer: %+v", r)
	}
	pcm := base64.StdEncoding.EncodeToString(make([]byte, 200))
	if r := run(`{"id":1,"cmd":"call_say","call":"A","pcm":"` + pcm + `"}`); !r.OK || say.waiting() != 100 {
		t.Fatalf("say: %+v, %d waiting", r, say.waiting())
	}
	if r := run(`{"id":1,"cmd":"call_say","call":"A","pcm":"%%"}`); r.OK {
		t.Fatal("that is not audio")
	}
	if r := run(`{"id":1,"cmd":"call_hush","call":"A"}`); !r.OK || say.waiting() != 0 {
		t.Fatalf("hush: %+v", r)
	}
	if r := run(`{"id":1,"cmd":"call_hangup","call":"A"}`); !r.OK || c.hungUp != 1 {
		t.Fatalf("hang up: %+v", r)
	}
}
