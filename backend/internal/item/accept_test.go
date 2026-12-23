package item

import (
	"errors"
	"math"
	"math/rand/v2"
	"testing"
	"time"
)

func TestAccept(t *testing.T) {
	clock := func(offset time.Duration, counter uint16, node string) HLC {
		return mustHLC(t, at.Add(offset), counter, node)
	}
	const ms = time.Millisecond

	tests := []struct {
		name         string
		stored, sent HLC
		want         HLC // "" if the change loses
	}{
		{"nothing stored", "", clock(-time.Hour, 3, "anna"), clock(-time.Hour, 3, "anna")},
		{"newer", clock(0, 0, "ben"), clock(time.Minute, 0, "anna"), clock(time.Minute, 0, "anna")},
		{"older", clock(0, 0, "ben"), clock(-time.Minute, 0, "anna"), ""},
		{"equal", clock(0, 0, "anna"), clock(0, 0, "anna"), ""},
		{"at the limit", clock(0, 0, "ben"), clock(MaxClockSkew, 3, "anna"), clock(MaxClockSkew, 3, "anna")},
		{"above the limit: the time of the server", clock(-ms, 0, "ben"), clock(MaxClockSkew+ms, 3, "anna"), clock(0, 3, "anna")},

		// The two cases of #564 with a phone 10 minutes ahead.
		{"its own earlier change, sent together", clock(0, 0, "anna"), clock(16*time.Minute, 0, "anna"), clock(0, 1, "anna")},
		{"a change of a clock 4 minutes ahead", clock(3*time.Minute, 5, "ben"), clock(10*time.Minute, 0, "anna"), clock(3*time.Minute, 6, "anna")},

		{"the counter decides against the server time", clock(0, 2, "ben"), clock(time.Hour, 3, "anna"), clock(0, 3, "anna")},
		{"a full counter takes the next millisecond", clock(time.Minute, math.MaxUint16, "ben"), clock(time.Hour, 0, "anna"), clock(time.Minute+ms, 0, "anna")},
		{"a full counter on both sides", clock(0, math.MaxUint16, "ben"), clock(time.Hour, math.MaxUint16, "anna"), clock(ms, 0, "anna")},

		// The server time was an hour ahead once, so such a clock is stored.
		{"stored in the future, older", clock(time.Hour, 0, "ben"), clock(time.Minute, 0, "anna"), ""},
		{"stored in the future, newer", clock(time.Hour, 0, "ben"), clock(2*time.Hour, 9, "anna"), clock(time.Hour, 1, "anna")},
		{"stored in the future, seen and counted on", clock(time.Hour, 4, "ben"), clock(time.Hour, 5, "anna"), clock(time.Hour, 5, "anna")},
		{"stored in the future, only the node is greater", clock(time.Hour, 4, "anna"), clock(time.Hour, 4, "ben"), clock(time.Hour, 4, "ben")},
		{"the same with a full counter", clock(time.Hour, math.MaxUint16, "anna"), clock(time.Hour, math.MaxUint16, "ben"), clock(time.Hour, math.MaxUint16, "ben")},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, wins, err := Accept(tt.stored, tt.sent, at)

			if err != nil || got != tt.want || wins != (tt.want != "") {
				t.Errorf("Accept() = %q, %t, %v; want %q", got, wins, err, tt.want)
			}
		})
	}

	t.Run("an invalid clock is refused, even if it would lose", func(t *testing.T) {
		for _, sent := range []HLC{"", "nonsense", "0-bad"} {
			if got, wins, err := Accept(clock(0, 0, "anna"), sent, at); !errors.Is(err, ErrInvalidHLC) || wins || got != "" {
				t.Errorf("Accept(%q) = %q, %t, %v; want ErrInvalidHLC", sent, got, wins, err)
			}
		}
	})

	t.Run("a broken stored clock is not the fault of the request", func(t *testing.T) {
		// Between the server time and the clock that was sent.
		broken := clock(0, 0, "anna") + "!"
		_, wins, err := Accept(broken, clock(time.Hour, 0, "anna"), at)
		if err == nil || errors.Is(err, ErrInvalidHLC) || wins {
			t.Errorf("Accept() = %t, %v; want an error that is not ErrInvalidHLC", wins, err)
		}
	})
}

// requireAccepted checks what Accept promises for one call.
func requireAccepted(t *testing.T, stored, sent HLC, now time.Time) (HLC, bool) {
	t.Helper()
	got, wins, err := Accept(stored, sent, now)
	if err != nil {
		t.Fatalf("Accept(%q, %q) error = %v", stored, sent, err)
	}
	if wins != (sent > stored) {
		t.Fatalf("Accept(%q, %q) wins = %t, want the greater clock to win", stored, sent, wins)
	}
	if !wins {
		return "", false
	}
	if _, err := ParseHLC(string(got)); err != nil {
		t.Fatalf("Accept(%q, %q) = %q, not a clock", stored, sent, got)
	}
	if got <= stored {
		t.Fatalf("Accept(%q, %q) = %q, the clock did not grow", stored, sent, got)
	}
	if got > sent {
		t.Fatalf("Accept(%q, %q) = %q, greater than sent: the next change of the device could lose", stored, sent, got)
	}
	if got.Node() != sent.Node() {
		t.Fatalf("Accept(%q, %q) = %q, want the node of the device", stored, sent, got)
	}
	// Nothing far in the future is stored. Only what is stored already can be
	// there, and a full counter adds a millisecond to that.
	limit := now.Add(MaxClockSkew)
	if ahead := stored.Wall().Add(time.Millisecond); ahead.After(limit) {
		limit = ahead
	}
	if got.Wall().After(limit) {
		t.Fatalf("Accept(%q, %q) = %q, further in the future than %v", stored, sent, got, limit)
	}
	return got, true
}

// Every pair of clocks around the edges: the server time, the limit, far
// ahead, and the ends of the counter.
func TestAccept_everyEdge(t *testing.T) {
	const ms = time.Millisecond
	var clocks []HLC
	for _, offset := range []time.Duration{-time.Hour, -ms, 0, ms, MaxClockSkew - ms, MaxClockSkew, MaxClockSkew + ms, MaxClockSkew + 2*ms, 24 * time.Hour} {
		for _, counter := range []uint16{0, 1, 2, math.MaxUint16 - 1, math.MaxUint16} {
			for _, node := range []string{"a", "b", "srv-c"} {
				clocks = append(clocks, mustHLC(t, at.Add(offset), counter, node))
			}
		}
	}
	for _, sent := range clocks {
		requireAccepted(t, "", sent, at)
		for _, stored := range clocks {
			requireAccepted(t, stored, sent, at)
		}
	}
}

// Devices with wrong clocks change the same field, partly offline, and the
// server time jumps. Whatever happens:
//   - a change wins if the device has seen the stored one (#516, #564),
//   - so it wins against every earlier change of the same device,
//   - a device that gets the events in any order and keeps the greatest clock
//     ends with the state of the server, like the categories do.
func TestAccept_devices(t *testing.T) {
	type change struct {
		clock HLC
		value int
	}
	type device struct {
		node   string
		offset time.Duration
		// last is the greatest clock the device has issued or seen.
		last  HLC
		queue []change
	}

	for seed := range uint64(300) {
		rnd := rand.New(rand.NewPCG(seed, 564)) //nolint:gosec // a fixed seed, so a failure can be repeated
		devices := []*device{
			{node: "right"},
			{node: "behind", offset: -10 * time.Minute},
			{node: "ahead", offset: 4 * time.Minute},
			{node: "far", offset: 10 * time.Minute},
			{node: "year", offset: 365 * 24 * time.Hour},
		}
		now := at
		var (
			serverOffset time.Duration
			stored       change
			events       []change
			value        int
		)
		// stamp works like the clock of the client (hlc.ts), once it takes over
		// every clock it sees (#516).
		stamp := func(d *device) HLC {
			wall, counter := now.Add(d.offset), uint16(0)
			if d.last != "" && !wall.After(d.last.Wall()) {
				wall, counter = d.last.Wall(), d.last.Counter()+1
			}
			d.last = mustHLC(t, wall, counter, d.node)
			return d.last
		}
		for range 120 {
			now = now.Add(time.Duration(rnd.IntN(120_000)) * time.Millisecond)
			if rnd.IntN(40) == 0 {
				serverOffset = time.Duration(rnd.IntN(3)-1) * time.Hour
			}
			d := devices[rnd.IntN(len(devices))]
			for range rnd.IntN(4) {
				value++
				d.queue = append(d.queue, change{stamp(d), value})
			}
			if rnd.IntN(3) == 0 {
				continue // offline
			}
			// Load first, now and then: then the device has seen everything.
			loaded := rnd.IntN(2) == 0
			if loaded {
				d.last = max(d.last, stored.clock)
				value++
				d.queue = append(d.queue, change{stamp(d), value})
			}
			ownWon := false
			for _, c := range d.queue {
				seen := stored.clock
				clock, wins := requireAccepted(t, stored.clock, c.clock, now.Add(serverOffset))
				if ownWon && !wins {
					t.Fatalf("seed %d: %s lost its later change %q against its own %q", seed, d.node, c.clock, seen)
				}
				if wins {
					stored, ownWon = change{clock, c.value}, true
					events = append(events, stored)
				}
			}
			if loaded && stored.value != value {
				t.Fatalf("seed %d: %s had seen the stored change, but its own lost", seed, d.node)
			}
			d.queue = nil
			d.last = max(d.last, stored.clock)
		}

		rnd.Shuffle(len(events), func(i, j int) { events[i], events[j] = events[j], events[i] })
		var held change
		for _, e := range events {
			if e.clock > held.clock {
				held = e
			}
		}
		if held != stored {
			t.Fatalf("seed %d: a device ended with %+v, the server has %+v", seed, held, stored)
		}
	}
}

// Without a clock that runs far ahead, the order in which the changes reach
// the server does not matter. With one it does, and that is accepted (#564):
// a change nobody has seen loses or wins depending on who arrives last.
func TestAccept_orderOfArrival(t *testing.T) {
	right := mustHLC(t, at, 0, "anna")
	ahead := mustHLC(t, at.Add(MaxClockSkew), 0, "ben")
	far := mustHLC(t, at.Add(10*time.Minute), 0, "clara")

	last := func(sent ...HLC) string {
		var stored HLC
		for i, s := range sent {
			// Some time passes between two requests.
			if clock, wins := requireAccepted(t, stored, s, at.Add(time.Duration(i)*time.Second)); wins {
				stored = clock
			}
		}
		return stored.Node()
	}

	for _, tt := range []struct {
		sent []HLC
		want string
	}{
		{[]HLC{right, ahead}, "ben"},
		{[]HLC{ahead, right}, "ben"},
		{[]HLC{right, far}, "clara"},
		{[]HLC{ahead, far}, "clara"},
		{[]HLC{far, ahead}, "ben"},
	} {
		if got := last(tt.sent...); got != tt.want {
			t.Errorf("after %v the change of %q is stored, want %q", tt.sent, got, tt.want)
		}
	}
}

// What the server does with a change that arrives again after a lost answer.
func TestAccept_repeat(t *testing.T) {
	minute := func(n int) time.Time { return at.Add(time.Duration(n) * time.Minute) }

	t.Run("up to the limit it never wins twice, whenever it comes", func(t *testing.T) {
		for _, ahead := range []time.Duration{-time.Hour, 0, MaxClockSkew} {
			sent := mustHLC(t, at.Add(ahead), 0, "anna")
			stored, _ := requireAccepted(t, "", sent, at)
			for n := range 20 {
				if _, wins := requireAccepted(t, stored, sent, minute(n)); wins {
					t.Errorf("%v ahead: the repeat after %d minutes wins", ahead, n)
				}
			}
		}
	})

	t.Run("a change that lost stays lost", func(t *testing.T) {
		stored := mustHLC(t, minute(4), 0, "ben")
		sent := mustHLC(t, minute(3), 0, "anna")
		for n := range 20 {
			if _, wins := requireAccepted(t, stored, sent, minute(n)); wins {
				t.Errorf("wins after %d minutes", n)
			}
		}
	})

	t.Run("far ahead it can win again, over a change in between (accepted)", func(t *testing.T) {
		sent := mustHLC(t, minute(10), 0, "anna")
		first, _ := requireAccepted(t, "", sent, minute(0))
		between, _ := requireAccepted(t, first, mustHLC(t, minute(1), 0, "ben"), minute(1))
		if _, wins := requireAccepted(t, between, sent, minute(2)); !wins {
			t.Error("the repeat lost; then docs/sync.md is wrong")
		}
		// Once somebody else has a later clock than the one sent, it is over.
		later, _ := requireAccepted(t, between, mustHLC(t, minute(11), 0, "ben"), minute(11))
		if _, wins := requireAccepted(t, later, sent, minute(12)); wins {
			t.Error("the repeat wins against a later clock")
		}
	})
}
