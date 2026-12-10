package runlog

import (
	"database/sql"
	"fmt"
)

var migrations = []string{`
CREATE TABLE runs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,scenario_id TEXT,scenario_name TEXT,test_run_id INTEGER NOT NULL DEFAULT 0,suite_id TEXT,started_at INTEGER NOT NULL,finished_at INTEGER NOT NULL DEFAULT 0,outcome TEXT,error TEXT,event_count INTEGER NOT NULL DEFAULT 0,dropped INTEGER NOT NULL DEFAULT 0,dropped_protected INTEGER NOT NULL DEFAULT 0,pinned INTEGER NOT NULL DEFAULT 0,verdict BLOB);
CREATE INDEX runs_started ON runs(started_at DESC);
CREATE INDEX runs_scenario ON runs(scenario_id,started_at DESC);
CREATE TABLE events(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,seq INTEGER NOT NULL,ts INTEGER NOT NULL,kind TEXT NOT NULL,level TEXT NOT NULL,source TEXT NOT NULL,instance_id TEXT,instance_label TEXT,node_id TEXT,call_id TEXT,sip_call_id TEXT,message TEXT NOT NULL,data TEXT,PRIMARY KEY(run_id,seq)) WITHOUT ROWID;
CREATE INDEX events_call ON events(run_id,sip_call_id,seq);
CREATE INDEX events_level ON events(run_id,level,seq);
CREATE TABLE sip_messages(run_id TEXT NOT NULL,seq INTEGER NOT NULL,sip_call_id TEXT,direction TEXT NOT NULL,method TEXT,code INTEGER,cseq INTEGER,branch TEXT,from_user TEXT,to_user TEXT,from_tag TEXT,to_tag TEXT,flags INTEGER NOT NULL DEFAULT 0,raw_hash BLOB,PRIMARY KEY(run_id,seq),FOREIGN KEY(run_id,seq) REFERENCES events(run_id,seq) ON DELETE CASCADE) WITHOUT ROWID;
CREATE INDEX sip_call ON sip_messages(run_id,sip_call_id,seq);
CREATE INDEX sip_number ON sip_messages(run_id,from_user,to_user);
CREATE TABLE raw_messages(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,hash BLOB NOT NULL,body BLOB NOT NULL,PRIMARY KEY(run_id,hash)) WITHOUT ROWID;
`, `
CREATE TABLE calls(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,sip_call_id TEXT NOT NULL,instance_id TEXT,instance_label TEXT,from_user TEXT,to_user TEXT,first_ts INTEGER NOT NULL,last_ts INTEGER NOT NULL,final_code INTEGER NOT NULL DEFAULT 0,result TEXT NOT NULL,reason TEXT,messages INTEGER NOT NULL,problems INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(run_id,sip_call_id)) WITHOUT ROWID;
CREATE INDEX calls_order ON calls(run_id,first_ts,sip_call_id);
CREATE INDEX calls_result ON calls(run_id,result,first_ts,sip_call_id);
CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
ALTER TABLE runs ADD COLUMN calls_built INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN failed INTEGER NOT NULL DEFAULT 0;
UPDATE runs SET failed=1 WHERE outcome='failed' OR json_extract(CAST(verdict AS TEXT),'$.passed')=0;
CREATE INDEX runs_failed ON runs(failed,started_at DESC);
`, `
ALTER TABLE runs ADD COLUMN baseline INTEGER NOT NULL DEFAULT 0;
CREATE INDEX runs_test_run ON runs(test_run_id);
`, `
CREATE TABLE series(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,kind TEXT NOT NULL,ts INTEGER NOT NULL,instance_id TEXT,sip_call_id TEXT,pool_id TEXT,elapsed_ms INTEGER,target_cps INTEGER,cps REAL,started INTEGER,active INTEGER,peak_active INTEGER,failed INTEGER,final INTEGER,received INTEGER,lost INTEGER,expected INTEGER,jitter_ms REAL,mos REAL);
CREATE INDEX series_run ON series(run_id,kind,ts);
DROP INDEX runs_started;
CREATE INDEX runs_order ON runs(started_at DESC,id DESC);
`}

func migrate(db *sql.DB) error {
	if _, err := db.Exec(`CREATE TABLE IF NOT EXISTS schema_version(version INTEGER NOT NULL)`); err != nil {
		return err
	}
	var version int
	if err := db.QueryRow(`SELECT coalesce(max(version),0) FROM schema_version`).Scan(&version); err != nil {
		return err
	}
	if version > len(migrations) {
		return fmt.Errorf("unsupported logs schema version %d", version)
	}
	for i := version; i < len(migrations); i++ {
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		if _, err = tx.Exec(migrations[i]); err == nil {
			_, err = tx.Exec(`DELETE FROM schema_version`)
		}
		if err == nil {
			_, err = tx.Exec(`INSERT INTO schema_version(version) VALUES(?)`, i+1)
		}
		if err != nil {
			tx.Rollback()
			return fmt.Errorf("logs migration %d: %w", i+1, err)
		}
		if err = tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}
