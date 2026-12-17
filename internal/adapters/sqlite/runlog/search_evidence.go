package runlog

import (
	"net/netip"
	"strconv"
	"strings"
)

const searchDialogs = `,
registrations AS (
	SELECT m.run_id, m.sip_call_id, max(m.from_user) AS from_user, max(m.to_user) AS to_user,
		min(e.ts) AS first_ts, max(e.ts) AS last_ts, max(m.seq) AS last_seq, count(*) AS messages
	FROM saved s JOIN sip_messages m ON m.run_id=s.id
	JOIN events e ON e.run_id=m.run_id AND e.seq=m.seq
	WHERE m.method='REGISTER' AND m.sip_call_id!=''
	GROUP BY m.run_id, m.sip_call_id
	HAVING NOT EXISTS (
		SELECT 1 FROM sip_messages i WHERE i.run_id=m.run_id AND i.sip_call_id=m.sip_call_id AND i.method='INVITE'
	)
),
dialogs AS (
	SELECT g.run_id, g.sip_call_id, e.instance_id, e.instance_label, g.from_user, g.to_user,
		g.first_ts, g.last_ts, CASE WHEN m.code>=200 THEN m.code ELSE 0 END AS final_code,
		coalesce(c.result, CASE WHEN m.code>=300 THEN 'failed' WHEN m.code>=200 THEN 'passed' ELSE 'incomplete' END) AS result,
		c.reason, g.messages, coalesce(c.problems,0) AS problems, 'REGISTER' AS method
	FROM registrations g JOIN sip_messages m ON m.run_id=g.run_id AND m.seq=g.last_seq
	JOIN events e ON e.run_id=g.run_id AND e.seq=g.last_seq
	LEFT JOIN calls c ON c.run_id=g.run_id AND c.sip_call_id=g.sip_call_id
	UNION ALL
	SELECT c.run_id, ` + callColumns + `, '' FROM saved s JOIN calls c ON c.run_id=s.id
	WHERE NOT EXISTS (SELECT 1 FROM registrations g WHERE g.run_id=c.run_id AND g.sip_call_id=c.sip_call_id)
)`

const searchEndpoints = `
WITH evidence AS (
	SELECT CAST(e.data AS TEXT) AS data FROM events e
	WHERE e.run_id=c.run_id AND e.sip_call_id=c.sip_call_id AND e.kind IN ('sip','rtp-diagnostics')
),
contacts(uri) AS (
	SELECT json_extract(binding.value,'$.uri') FROM evidence, json_each(data,'$.sipMessage.registrationContacts') binding
	WHERE c.method='REGISTER' AND binding.type='object'
	UNION ALL
	SELECT json_extract(data,'$.sipMessage.natRegister.Contact') FROM evidence WHERE c.method='REGISTER'
),
authorities(value) AS (
	SELECT substr(uri,1,min(instr(uri||';',';'),instr(uri||'?','?'))-1) FROM contacts
	WHERE uri LIKE 'sip:%' OR uri LIKE 'sips:%'
),
endpoints(endpoint) AS (
	SELECT addr.value FROM evidence, json_each(json_extract(data,
		'$.sipMessage.sourceAddr', '$.sipMessage.destinationAddr', '$.sipMessage.contactAddr',
		'$.sipMessage.viaAddr', '$.sipMessage.sdpAudioAddr', '$.sipMessage.natRegister.SentBy',
		'$.sipMessage.natRegister.LocalSocket', '$.sipMessage.natRegister.Mapped',
		'$.rtpDiagnostics.media.localAddr', '$.rtpDiagnostics.media.sdpRemote',
		'$.rtpDiagnostics.media.txAddr', '$.rtpDiagnostics.media.rxAddr'
	)) addr WHERE addr.type='text'
	UNION ALL
	SELECT CASE WHEN instr(received,':') THEN '['||received||']' ELSE coalesce(received,'') END ||
		CASE WHEN CAST(rport AS INTEGER) BETWEEN 1 AND 65535 THEN ':'||rport ELSE '' END
	FROM (SELECT json_extract(data,'$.sipMessage.viaReceived') AS received, json_extract(data,'$.sipMessage.viaRport') AS rport FROM evidence)
	UNION ALL
	SELECT substr(value,1+max(instr(value,'@'),instr(value,':'))) FROM authorities
)
SELECT endpoint FROM endpoints WHERE length(endpoint) BETWEEN 1 AND 260 AND endpoint NOT GLOB '*[ @;?=/]*' AND `

func searchMatch(text string) (string, []any) {
	const direct = `instr(lower(c.sip_call_id),lower(?)) OR instr(lower(c.from_user),lower(?)) OR instr(lower(c.to_user),lower(?))`
	args := []any{text, text, text}
	var predicate string
	if port, err := strconv.ParseUint(strings.TrimPrefix(text, ":"), 10, 16); err == nil && port != 0 {
		predicate = `endpoint LIKE ?`
		args = append(args, "%:"+strconv.FormatUint(port, 10))
	} else if !strings.ContainsAny(text, ".:") || strings.ContainsAny(text, " @;?=/") {
		return `CASE WHEN ` + direct + ` THEN '' END`, args
	} else if pair, err := netip.ParseAddrPort(text); err == nil {
		predicate = `endpoint=? COLLATE NOCASE`
		args = append(args, pair.String())
	} else if addr, err := netip.ParseAddr(strings.Trim(text, "[]")); err == nil {
		host := addr.String()
		if addr.Is6() {
			host = "[" + host + "]"
		}
		predicate = `(endpoint=? COLLATE NOCASE OR instr(lower(endpoint),lower(?))=1)`
		args = append(args, host, host+":")
	} else {
		predicate = `instr(lower(endpoint),lower(?))`
		args = append(args, text)
	}
	return `CASE WHEN ` + direct + ` THEN '' ELSE (` + searchEndpoints + predicate + ` LIMIT 1) END`, args
}
