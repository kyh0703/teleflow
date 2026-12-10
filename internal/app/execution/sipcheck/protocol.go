package sipcheck

import (
	"crypto/sha256"
	"fmt"
	"net"
	"slices"
	"strconv"
	"strings"
)

const maxProtocolKinds = 100

type ProtocolProblem struct {
	Direction string `json:"direction"`
	Message   string `json:"message"`
	Problem   string `json:"problem"`
	Count     int    `json:"count"`
	CallID    string `json:"callId,omitempty"`
	Instance  string `json:"instance,omitempty"`
	Raw       string `json:"raw,omitempty"`
	Example   string `json:"example,omitempty"`
	Rewritten bool   `json:"rewritten,omitempty"`
}

type protocolKey struct{ direction, message, problem string }

type offerKey struct{ instance, callID string }

type offerTransaction struct {
	cseq   uint64
	method string
	sent   bool
}

type pendingOffer struct {
	sdp          sdpSession
	transaction  offerTransaction
	fromResponse bool
}

type offerState struct {
	pending     *pendingOffer
	answered    []offerTransaction
	inviteNoSDP []offerTransaction
	initial     offerTransaction
}

type protocolIssue struct{ text, example string }

type protocolFingerprint struct {
	instance, direction string
	digest              [32]byte
}

type protocolTracker struct {
	messages int
	problems int
	dropped  int
	index    map[protocolKey]int
	list     []ProtocolProblem
	offers   map[offerKey]*offerState
	seen     map[protocolFingerprint]struct{}
	recent   []protocolFingerprint
	next     int
}

func (p *protocolTracker) observe(event, msg map[string]any) {
	raw, _ := msg["raw"].(string)
	if raw == "" {
		return
	}
	direction, _ := msg["direction"].(string)
	instance, _ := event["instanceId"].(string)
	if instance == "" {
		instance, _ = event["instanceLabel"].(string)
	}
	fingerprint := protocolFingerprint{instance, direction, sha256.Sum256([]byte(raw))}
	if _, found := p.seen[fingerprint]; found {
		return
	}
	if p.seen == nil {
		p.seen = make(map[protocolFingerprint]struct{})
	}
	fingerprint.instance = strings.Clone(instance)
	fingerprint.direction = strings.Clone(direction)
	if len(p.recent) == 4096 {
		delete(p.seen, p.recent[p.next])
		p.recent[p.next] = fingerprint
		p.next = (p.next + 1) % len(p.recent)
	} else {
		p.recent = append(p.recent, fingerprint)
	}
	p.seen[fingerprint] = struct{}{}
	p.messages++
	if unparsed, _ := msg["unparsed"].(bool); unparsed {
		p.add(protocolKey{direction, "unparsed", "message could not be parsed"}, "", instance, raw, "", false)
		return
	}
	wire := parseSIPWire(raw)
	rewritten, _ := msg["rewritten"].(bool)
	problems := wire.problems(rewritten)
	var sdp *sdpSession
	if wire.hasSDP() {
		session := parseSDP(wire.body)
		problems = append(problems, session.problems...)
		sdp = &session
	}
	problems = append(problems, p.offerAnswer(offerKey{instance, wire.callID()}, &wire, sdp, direction)...)
	for _, problem := range problems {
		p.add(protocolKey{direction, wire.label(), problem.text}, wire.callID(), instance, raw, problem.example, rewritten)
	}
}

func (p *protocolTracker) add(key protocolKey, callID, instance, raw, example string, rewritten bool) {
	p.problems++
	if i, found := p.index[key]; found {
		if i >= 0 {
			p.list[i].Count++
		}
		return
	}
	if p.index == nil {
		p.index = make(map[protocolKey]int)
	}
	key = protocolKey{strings.Clone(key.direction), strings.Clone(key.message), strings.Clone(key.problem)}
	if len(p.list) == maxProtocolKinds {
		p.index[key] = -1
		p.dropped++
		return
	}
	p.index[key] = len(p.list)
	if len(example) > 256 {
		example = example[:256]
	}
	p.list = append(p.list, ProtocolProblem{
		Direction: key.direction, Message: key.message, Problem: key.problem, Count: 1,
		CallID: strings.Clone(callID), Instance: strings.Clone(instance), Raw: redactCredentials(raw),
		Example: strings.Clone(example), Rewritten: rewritten,
	})
}

func (p *protocolTracker) finish() (int, int, []ProtocolProblem) {
	return p.messages, p.problems, p.list
}

func redactCredentials(raw string) string {
	lines := strings.SplitAfter(raw, "\n")
	kept := make([]string, 0, len(lines))
	redacting := false
	for i, line := range lines {
		content := strings.TrimRight(line, "\r\n")
		if content == "" {
			kept = append(kept, lines[i:]...)
			break
		}
		if content[0] == ' ' || content[0] == '\t' {
			if !redacting {
				kept = append(kept, line)
			}
			continue
		}
		name, _, found := strings.Cut(content, ":")
		redacting = found && (strings.EqualFold(strings.TrimSpace(name), "Authorization") || strings.EqualFold(strings.TrimSpace(name), "Proxy-Authorization"))
		if redacting {
			line = name + ": [redacted]" + line[len(content):]
		}
		kept = append(kept, line)
	}
	return strings.Join(kept, "")
}

func (p *protocolTracker) offerAnswer(key offerKey, wire *sipWire, sdp *sdpSession, direction string) []protocolIssue {
	cseq, method, ok := wire.cseq()
	if !ok || key.callID == "" {
		return nil
	}
	tx := offerTransaction{cseq, method, direction == "sent"}
	tx.method = strings.Clone(method)
	if !wire.request {
		tx.sent = !tx.sent
	}
	state := p.offers[key]
	if wire.request && method == "CANCEL" || !wire.request && method == "BYE" && wire.code >= 200 && wire.code < 300 {
		delete(p.offers, key)
		return nil
	}
	if !wire.request && wire.code >= 300 {
		if state != nil {
			if state.initial == tx {
				delete(p.offers, key)
			} else if state.pending != nil && state.pending.transaction == tx {
				state.pending = nil
			}
		}
		return nil
	}
	if state == nil {
		if sdp == nil && !(wire.request && method == "INVITE") {
			return nil
		}
		if p.offers == nil {
			p.offers = make(map[offerKey]*offerState)
		}
		state = &offerState{initial: tx}
		key = offerKey{strings.Clone(key.instance), strings.Clone(key.callID)}
		p.offers[key] = state
	}
	if wire.request {
		if method == "INVITE" && sdp == nil {
			if !slices.Contains(state.inviteNoSDP, tx) {
				state.inviteNoSDP = append(state.inviteNoSDP, tx)
			}
			return nil
		}
		if sdp == nil {
			return nil
		}
		if pending := state.pending; pending != nil && pending.fromResponse && pending.transaction.sent == tx.sent &&
			(method == "ACK" && pending.transaction.cseq == cseq || method == "PRACK" || method == "UPDATE") {
			state.pending = nil
			return compareOfferAnswer(pending.sdp, *sdp)
		}
		if (method == "INVITE" || method == "UPDATE" || method == "PRACK") && state.pending == nil && !slices.Contains(state.answered, tx) {
			state.pending = &pendingOffer{sdp: cloneOffer(*sdp), transaction: tx}
		}
		return nil
	}
	if sdp == nil || wire.code < 101 || wire.code > 299 || slices.Contains(state.answered, tx) {
		return nil
	}
	if pending := state.pending; pending != nil && !pending.fromResponse && pending.transaction == tx {
		state.pending = nil
		state.answered = append(state.answered, tx)
		return compareOfferAnswer(pending.sdp, *sdp)
	}
	if method == "INVITE" && state.pending == nil && slices.Contains(state.inviteNoSDP, tx) {
		state.pending = &pendingOffer{sdp: cloneOffer(*sdp), transaction: tx, fromResponse: true}
		state.answered = append(state.answered, tx)
	}
	return nil
}

func cloneOffer(session sdpSession) sdpSession {
	for i := range session.media {
		media := &session.media[i]
		media.kind = strings.Clone(media.kind)
		media.direction = strings.Clone(media.direction)
		formats := make([]string, len(media.formats))
		for j, format := range media.formats {
			formats[j] = strings.Clone(format)
		}
		media.formats = formats
	}
	session.problems = nil
	return session
}

type sipHeader struct{ name, value string }

type sipWire struct {
	start     string
	request   bool
	validLine bool
	method    string
	code      int
	headers   []sipHeader
	body      string
	bareLF    bool
}

var compactHeaders = map[string]string{
	"i": "Call-ID", "m": "Contact", "l": "Content-Length", "c": "Content-Type",
	"f": "From", "t": "To", "v": "Via",
}

var knownHeaders = map[string]string{
	"via": "Via", "from": "From", "to": "To", "call-id": "Call-ID", "cseq": "CSeq",
	"max-forwards": "Max-Forwards", "contact": "Contact", "content-length": "Content-Length",
	"content-type": "Content-Type",
}

func parseSIPWire(raw string) sipWire {
	var wire sipWire
	head, body, found := strings.Cut(raw, "\r\n\r\n")
	if !found {
		head, body, wire.bareLF = strings.Cut(raw, "\n\n")
	}
	lines := strings.Split(head, "\n")
	for i, line := range lines {
		if i < len(lines)-1 && !strings.HasSuffix(line, "\r") {
			wire.bareLF = true
		}
		lines[i] = strings.TrimSuffix(line, "\r")
	}
	wire.start, wire.body = lines[0], body
	wire.parseStart()
	for _, line := range lines[1:] {
		if line == "" {
			continue
		}
		if (line[0] == ' ' || line[0] == '\t') && len(wire.headers) != 0 {
			wire.headers[len(wire.headers)-1].value += " " + strings.TrimSpace(line)
			continue
		}
		name, value, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		name = strings.TrimSpace(name)
		switch name {
		case "Via", "From", "To", "Call-ID", "CSeq", "Max-Forwards", "Contact", "Content-Length", "Content-Type":
		default:
			lower := strings.ToLower(name)
			if canonical, known := compactHeaders[lower]; known {
				name = canonical
			} else if canonical, known := knownHeaders[lower]; known {
				name = canonical
			}
		}
		wire.headers = append(wire.headers, sipHeader{name, strings.TrimSpace(value)})
	}
	return wire
}

func (w *sipWire) parseStart() {
	first, rest, _ := strings.Cut(w.start, " ")
	if strings.HasPrefix(first, "SIP/") {
		code, reason, hasReason := strings.Cut(rest, " ")
		w.code, _ = strconv.Atoi(code)
		w.validLine = first == "SIP/2.0" && len(code) == 3 && w.code >= 100 && w.code <= 699 && hasReason && !strings.HasPrefix(reason, " ")
		return
	}
	w.request, w.method = true, first
	uri, version, found := strings.Cut(rest, " ")
	w.validLine = found && uri != "" && !strings.ContainsAny(uri, " \t") && validMethod(first) && version == "SIP/2.0"
}

func (w *sipWire) count(name string) int {
	count := 0
	for _, header := range w.headers {
		if header.name == name {
			count++
		}
	}
	return count
}

func (w *sipWire) value(name string) string {
	for _, header := range w.headers {
		if header.name == name {
			return header.value
		}
	}
	return ""
}

func (w *sipWire) callID() string {
	return w.value("Call-ID")
}

func (w *sipWire) cseq() (uint64, string, bool) {
	value := w.value("CSeq")
	at := strings.IndexAny(value, " \t")
	if at < 0 {
		return 0, "", false
	}
	seq, err := strconv.ParseUint(value[:at], 10, 32)
	method := strings.TrimSpace(value[at+1:])
	return seq, method, err == nil && validMethod(method)
}

func (w *sipWire) label() string {
	if w.request {
		return w.method
	}
	if _, method, ok := w.cseq(); ok {
		return fmt.Sprintf("%d (%s)", w.code, method)
	}
	return strconv.Itoa(w.code)
}

func (w *sipWire) hasSDP() bool {
	mediaType, _, _ := strings.Cut(w.value("Content-Type"), ";")
	return w.body != "" && strings.EqualFold(strings.TrimSpace(mediaType), "application/sdp")
}

func (w *sipWire) problems(rewritten bool) []protocolIssue {
	var problems []protocolIssue
	add := func(text, example string) { problems = append(problems, protocolIssue{text, example}) }
	if !rewritten && !w.validLine {
		if w.request {
			add("start line: expected METHOD Request-URI SIP/2.0", "")
		} else {
			add("start line: expected SIP/2.0 CODE Reason", "")
		}
	}
	if !rewritten && w.bareLF {
		add("line ends: LF without CR; SIP lines end with CRLF", "")
	}
	for _, name := range []string{"Via", "From", "To", "Call-ID", "CSeq", "Max-Forwards"} {
		if name == "Max-Forwards" && !w.request {
			continue
		}
		if w.count(name) == 0 {
			if name == "Max-Forwards" {
				add("Max-Forwards: missing; a request must have it", "")
			} else {
				add(name+": missing; every message must have it", "")
			}
		}
	}
	for _, name := range []string{"From", "To", "Call-ID", "CSeq", "Max-Forwards", "Content-Length", "Content-Type"} {
		if count := w.count(name); count > 1 {
			add(name+": appears more than once; it must appear once", strconv.Itoa(count))
		}
	}
	if via := w.value("Via"); via != "" {
		first, _, _ := strings.Cut(via, ",")
		if branch, ok := headerParam(first, "branch"); !ok {
			add("Via: no branch parameter", "")
		} else if !strings.HasPrefix(branch, "z9hG4bK") {
			add("Via: branch does not start with z9hG4bK", branch)
		}
	}
	if from := w.value("From"); from != "" {
		if _, ok := headerParam(from, "tag"); !ok {
			add("From: no tag", "")
		}
	}
	if to := w.value("To"); to != "" && !w.request && w.code > 100 {
		if _, ok := headerParam(to, "tag"); !ok {
			add("To: no tag; every response except 100 must have one", "")
		}
	}
	_, method, ok := w.cseq()
	switch {
	case w.value("CSeq") == "":
	case !ok:
		add("CSeq: expected a number and a method", w.value("CSeq"))
	case w.request && method != w.method:
		add("CSeq: method does not match the request method", w.value("CSeq"))
	}
	if w.count("Contact") == 0 {
		switch {
		case w.request && w.method == "INVITE":
			add("Contact: missing in INVITE", "")
		case !w.request && w.code >= 200 && w.code < 300 && method == "INVITE":
			add("Contact: missing in 2xx to INVITE", "")
		}
	}
	if length := w.value("Content-Length"); !rewritten && length != "" && !strings.Contains(w.body, "[redacted]") {
		if n, err := strconv.Atoi(length); err != nil || n != len(w.body) {
			add("Content-Length: does not match the body length", fmt.Sprintf("%s; body %d", length, len(w.body)))
		}
	}
	if w.body != "" && w.count("Content-Type") == 0 {
		add("Content-Type: missing for a message with a body", "")
	}
	return problems
}

func headerParam(value, name string) (string, bool) {
	if i := strings.LastIndexByte(value, '>'); i >= 0 {
		value = value[i+1:]
	}
	for _, param := range strings.Split(value, ";")[1:] {
		key, val, _ := strings.Cut(strings.TrimSpace(param), "=")
		if strings.EqualFold(strings.TrimSpace(key), name) {
			return strings.TrimSpace(val), true
		}
	}
	return "", false
}

type sdpMedia struct {
	kind      string
	port      int
	formats   []string
	rtpmap    map[string]string
	direction string
	hasConn   bool
}

type sdpSession struct {
	media    []sdpMedia
	problems []protocolIssue
}

var staticPayloadNames = map[string]string{
	"0": "pcmu/8000", "3": "gsm/8000", "4": "g723/8000", "5": "dvi4/8000", "6": "dvi4/16000",
	"7": "lpc/8000", "8": "pcma/8000", "9": "g722/8000", "10": "l16/44100", "11": "l16/44100",
	"12": "qcelp/8000", "13": "cn/8000", "14": "mpa/90000", "15": "g728/8000", "18": "g729/8000",
	"26": "jpeg/90000", "31": "h261/90000", "32": "mpv/90000", "34": "h263/90000",
}

func parseSDP(body string) sdpSession {
	var session sdpSession
	problem := func(text, example string) {
		session.problems = append(session.problems, protocolIssue{"sdp: " + text, example})
	}
	first, _, _ := strings.Cut(body, "\n")
	if strings.TrimSuffix(first, "\r") != "v=0" {
		problem("the first line must be v=0", "")
	}
	counts := map[byte]int{}
	sessionConn, sessionDirection := false, "sendrecv"
	var current *sdpMedia
	for line := range strings.SplitSeq(body, "\n") {
		line = strings.TrimSuffix(line, "\r")
		if len(line) < 2 || line[1] != '=' {
			continue
		}
		kind, value := line[0], line[2:]
		if current == nil && kind != 'm' {
			counts[kind]++
		}
		switch kind {
		case 'c':
			checkConnection(value, problem)
			if current == nil {
				sessionConn = true
			} else {
				current.hasConn = true
			}
		case 'm':
			fields := strings.Fields(value)
			session.media = append(session.media, sdpMedia{rtpmap: map[string]string{}, direction: sessionDirection})
			current = &session.media[len(session.media)-1]
			if len(fields) < 4 {
				problem("m= line: expected media, port, proto and formats", value)
				continue
			}
			current.kind = fields[0]
			portText, _, _ := strings.Cut(fields[1], "/")
			current.port, _ = strconv.Atoi(portText)
			current.formats = fields[3:]
			if strings.Contains(fields[2], "RTP/") {
				for _, format := range current.formats {
					if pt, err := strconv.Atoi(format); err != nil || pt < 0 || pt > 127 {
						problem("m="+current.kind+": payload type is outside 0-127", format)
					}
				}
			}
		case 'a':
			name, attr, _ := strings.Cut(value, ":")
			switch name {
			case "sendrecv", "sendonly", "recvonly", "inactive":
				if current == nil {
					sessionDirection = name
				} else {
					current.direction = name
				}
			case "rtpmap":
				if current != nil {
					pt, codec, _ := strings.Cut(attr, " ")
					codecName, rate, _ := strings.Cut(strings.TrimSpace(codec), "/")
					rate, _, _ = strings.Cut(rate, "/")
					current.rtpmap[strings.Clone(pt)] = strings.ToLower(codecName + "/" + rate)
				}
			}
		}
	}
	for _, field := range []byte{'o', 's', 't'} {
		switch {
		case counts[field] == 0:
			problem(string(field)+"= missing", "")
		case counts[field] > 1 && field != 't':
			problem(string(field)+"= appears more than once; it must appear once", strconv.Itoa(counts[field]))
		}
	}
	for _, media := range session.media {
		if !sessionConn && !media.hasConn && media.port != 0 {
			problem("m="+media.kind+" has no c= line, and the session has none", "")
		}
		for _, format := range media.formats {
			if pt, err := strconv.Atoi(format); err == nil && pt >= 96 && pt <= 127 && media.rtpmap[format] == "" {
				problem("m="+media.kind+": dynamic payload type has no a=rtpmap", format)
			}
		}
		for _, pt := range sortedKeys(media.rtpmap) {
			if !slices.Contains(media.formats, pt) {
				problem("m="+media.kind+": a=rtpmap for a payload type which m= does not list", pt)
			}
		}
	}
	return session
}

func sortedKeys(values map[string]string) []string {
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	return keys
}

func checkConnection(value string, problem func(string, string)) {
	fields := strings.Fields(value)
	if len(fields) != 3 || fields[0] != "IN" || fields[1] != "IP4" && fields[1] != "IP6" {
		problem("c=: expected IN IP4|IP6 address", value)
		return
	}
	host, _, _ := strings.Cut(fields[2], "/")
	ip := net.ParseIP(host)
	if ip != nil && (fields[1] == "IP4") != (ip.To4() != nil) {
		problem("c=: address does not match its address family", value)
	}
}

func (m sdpMedia) codec(pt string) string {
	if name := m.rtpmap[pt]; name != "" {
		return name
	}
	return staticPayloadNames[pt]
}

var answerDirections = map[string][]string{
	"sendonly": {"recvonly", "inactive"},
	"recvonly": {"sendonly", "inactive"},
	"inactive": {"inactive"},
}

func compareOfferAnswer(offer, answer sdpSession) []protocolIssue {
	if len(answer.media) != len(offer.media) {
		return []protocolIssue{{"offer/answer: the answer and offer have different m= line counts", fmt.Sprintf("answer %d; offer %d", len(answer.media), len(offer.media))}}
	}
	var problems []protocolIssue
	for i, got := range answer.media {
		offered := offer.media[i]
		if got.port == 0 {
			continue
		}
		common := false
		for _, pt := range got.formats {
			name := got.codec(pt)
			if strings.HasPrefix(name, "telephone-event/") || strings.HasPrefix(name, "cn/") {
				continue
			}
			for _, offeredPT := range offered.formats {
				if name != "" && name == offered.codec(offeredPT) || name == "" && pt == offeredPT && got.kind == offered.kind {
					common = true
					break
				}
			}
			if common {
				break
			}
		}
		if !common {
			problems = append(problems, protocolIssue{"offer/answer: the answer has no media format in common with the offer", got.kind})
		}
		if allowed, limited := answerDirections[offered.direction]; limited && !slices.Contains(allowed, got.direction) {
			problems = append(problems, protocolIssue{"offer/answer: the answer direction does not fit the offer", got.direction + "; offer " + offered.direction})
		}
	}
	return problems
}
