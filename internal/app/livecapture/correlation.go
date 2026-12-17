package livecapture

import (
	"net/netip"
	"strings"
	"time"
)

type transaction struct {
	callID, from, branch, method string
	cseq                         uint32
}

type negotiation struct {
	order     int
	to        string
	offer     audioDescription
	hasSDP    bool
	cancelled bool
}

type dialogID struct {
	callID, first, second string
}

type mediaPair struct{ a, b netip.AddrPort }

type dialogMedia struct {
	order       int
	inviteOrder int
	pair        mediaPair
	confirmed   bool
	lateOffer   audioDescription
	pending     *pendingACK
	watch       *mediaWatch
}

type mediaIndex struct {
	requests     map[transaction]negotiation
	dialogs      map[dialogID]dialogMedia
	routes       map[mediaPair]map[dialogID]mediaMatch
	ended        map[dialogID]int
	overflow     bool
	latestMS     int64
	revision     int
	finished     []Diagnostic
	nextFinished int
}

func (m *mediaIndex) lookup(src, dst netip.AddrPort) mediaMatch {
	if m.overflow {
		return mediaMatch{ambiguous: true}
	}
	owners := m.routes[mediaPair{src, dst}]
	if len(owners) > 1 {
		return mediaMatch{ambiguous: true}
	}
	for _, owner := range owners {
		return owner
	}
	return mediaMatch{}
}

func (m *mediaIndex) observe(msg Message, f *fields) {
	m.latestMS = max(m.latestMS, msg.Timestamp)
	if m.overflow {
		return
	}
	switch msg.Method {
	case "INVITE", "UPDATE", "ACK", "BYE", "CANCEL":
	default:
		return
	}
	from, to := f[19], f[20]
	branch, _, _ := strings.Cut(f[21], "|")
	if from == "" || len(from) > 256 || len(to) > 256 || len(branch) > 512 || strings.Contains(from, "|") || strings.Contains(to, "|") {
		return
	}
	id := dialogID{msg.CallID, min(from, to), max(from, to)}
	tx := transaction{msg.CallID, from, branch, msg.Method, msg.CSeq}
	if msg.Method == "BYE" {
		if to != "" && (msg.Code == 0 || msg.Code >= 200 && msg.Code < 300) {
			m.retire(id, msg.Sequence)
		}
		return
	}
	if msg.Method == "ACK" {
		dialog, found := m.dialogs[id]
		if found && msg.Code == 0 && dialog.pending != nil && dialog.pending.from == from && dialog.pending.answer.CSeq == msg.CSeq {
			dialog.pending = nil
			if dialog.lateOffer.endpoint.IsValid() {
				m.bind(id, dialogMedia{order: dialog.order, inviteOrder: dialog.inviteOrder, confirmed: true}, dialog.lateOffer, readAudio(f))
			} else {
				if dialog.watch != nil {
					dialog.watch.active = true
				}
				m.dialogs[id] = dialog
			}
		}
		return
	}
	if branch == "" {
		return
	}
	if msg.Method == "CANCEL" {
		if msg.Code == 0 {
			tx.method = "INVITE"
			m.cancelEarly(tx)
		}
		return
	}
	if msg.Code == 0 {
		if _, exists := m.requests[tx]; exists {
			return
		}
		if m.requests == nil {
			m.requests = make(map[transaction]negotiation)
		}
		if len(m.requests) >= maxMessages {
			for key, offer := range m.requests {
				if msg.Sequence-offer.order >= maxMessages {
					delete(m.requests, key)
				}
			}
		}
		tx.from, tx.branch = strings.Clone(from), strings.Clone(branch)
		m.requests[tx] = negotiation{order: msg.Sequence, to: strings.Clone(to), offer: readAudio(f), hasSDP: f[22] != ""}
		return
	}
	req, found := m.requests[tx]
	if !found || to == "" || req.to != "" && req.to != to || req.order <= m.ended[id] {
		return
	}
	current := m.dialogs[id]
	finalAfterUpdate := msg.Code >= 200 && msg.Method == "INVITE" && !current.confirmed &&
		current.inviteOrder == req.order && current.order > req.order
	if current.order > req.order && !finalAfterUpdate || current.order == req.order && current.confirmed {
		return
	}
	if msg.Code >= 300 {
		if current.order == 0 || current.order == req.order || finalAfterUpdate {
			m.retire(id, msg.Sequence)
		}
		return
	}
	if msg.Code < 200 && (req.cancelled || msg.Code < 180 || f[22] == "" || !req.hasSDP || current.confirmed) {
		return
	}
	id.first, id.second = strings.Clone(id.first), strings.Clone(id.second)
	dialog := dialogMedia{order: req.order, inviteOrder: req.order, confirmed: msg.Code >= 200}
	if msg.Method == "INVITE" && dialog.confirmed {
		dialog.pending = &pendingACK{from: strings.Clone(from), answer: msg, seen: time.Now()}
	} else if msg.Method == "UPDATE" {
		if !req.hasSDP && f[22] == "" {
			return
		}
		dialog.inviteOrder = current.inviteOrder
		dialog.pending = current.pending
		dialog.confirmed = current.confirmed
	}
	if finalAfterUpdate || f[22] == "" && current.order == req.order {
		current.confirmed, current.pending = dialog.confirmed, dialog.pending
		m.dialogs[id] = current
		return
	}
	answer := readAudio(f)
	if !req.hasSDP && msg.Method == "INVITE" && dialog.confirmed {
		dialog.lateOffer = answer
	}
	m.bind(id, dialog, req.offer, answer)
}

func (m *mediaIndex) cancelEarly(tx transaction) {
	req, ok := m.requests[tx]
	if !ok || req.cancelled {
		return
	}
	req.cancelled = true
	m.requests[tx] = req
	for id, dialog := range m.dialogs {
		if dialog.inviteOrder == req.order && !dialog.confirmed {
			m.unbind(id)
		}
	}
}

func (m *mediaIndex) retire(id dialogID, order int) {
	m.keepFinalFinding(id)
	m.unbind(id)
	if m.ended == nil {
		m.ended = make(map[dialogID]int)
	}
	if len(m.ended) >= maxMessages {
		for key, ended := range m.ended {
			if order-ended >= maxMessages {
				delete(m.ended, key)
			}
		}
	}
	id.first, id.second = strings.Clone(id.first), strings.Clone(id.second)
	m.ended[id] = order
}

func (m *mediaIndex) unbind(id dialogID) {
	old, found := m.dialogs[id]
	if !found {
		return
	}
	delete(m.dialogs, id)
	for _, pair := range [2]mediaPair{old.pair, {old.pair.b, old.pair.a}} {
		owners := m.routes[pair]
		delete(owners, id)
		if len(owners) == 0 {
			delete(m.routes, pair)
		}
	}
}

func (m *mediaIndex) bind(id dialogID, dialog dialogMedia, offer, answer audioDescription) {
	m.unbind(id)
	if len(m.dialogs) >= maxMessages {
		m.overflow = true
		return
	}
	if m.dialogs == nil {
		m.dialogs = make(map[dialogID]dialogMedia)
		m.routes = make(map[mediaPair]map[dialogID]mediaMatch)
	}
	if offer.endpoint.IsValid() && answer.endpoint.IsValid() && offer.endpoint != answer.endpoint {
		dialog.pair = mediaPair{offer.endpoint, answer.endpoint}
		m.revision++
		dialog.watch = &mediaWatch{order: m.revision, duplex: offer.duplex && answer.duplex, active: dialog.confirmed && dialog.pending == nil}
		for _, existing := range m.routes[dialog.pair] {
			existing.watch.window = directionWindow{}
			existing.watch.order = m.revision
		}
		for _, pair := range [2]mediaPair{dialog.pair, {answer.endpoint, offer.endpoint}} {
			if m.routes[pair] == nil {
				m.routes[pair] = make(map[dialogID]mediaMatch)
			}
			clocks := answer.clocks
			if pair.b == offer.endpoint {
				clocks = offer.clocks
			}
			m.routes[pair][id] = mediaMatch{callID: id.callID, clocks: clocks, watch: dialog.watch}
		}
	}
	m.dialogs[id] = dialog
}
