# TeleFlow Web

## 7-day trial and license portal

Run the following from the repository root. Use the same public key and official release date for the service and the Pro client. Never put the issuer private key on the web server. Configure `TELEFLOW_SMTP_ADDR` (`host:port`), `TELEFLOW_SMTP_FROM`, and, for authenticated mail, `TELEFLOW_SMTP_USER` and `TELEFLOW_SMTP_PASSWORD` through your service manager. SMTP requires STARTTLS except for an unauthenticated relay on a literal loopback IP.

```sh
export TELEFLOW_LICENSE_SERVER_URL=https://licenses.example.com
metadata="$(go run ./tools/license-issuer build-flags \
  --public "$TELEFLOW_LICENSE_PUBLIC_KEY_FILE" --release-date "$TELEFLOW_RELEASE_DATE")" || exit 1
go build -ldflags "$metadata" -o bin/license-server ./apps/server/license-server
task release:pro
bin/license-server -data /var/lib/teleflow -web apps/web/portal
```

Replace the example origin with your HTTPS origin before building. Deploy the binary and `apps/web/portal` together. Pass `-download` with the HTTPS URL of the matching release to show its download link. Without public-key metadata the server can issue trials but cannot check paid files. A Pro build without `TELEFLOW_LICENSE_SERVER_URL` supports offline files only. Development builds do not enforce licensing.

Forward `/` and `/api/v1/` to `127.0.0.1:8787` through an HTTPS reverse proxy. Do not log request bodies or Authorization headers. Limit request rates at the proxy as well: the service uses the direct peer IP, so a shared proxy shares its quota. Run one instance with a persistent, private data directory outside the web root. Back up `trials.db` with SQLite's online backup tools; losing the database loses active trials and duplicate prevention.

The portal emails a single-use code valid for 30 minutes. In Settings → General → License, activate it to start 168 hours. Further activations for the same email use the first expiry. Online trial checks send a bearer token, not SIP data. Paid `.tfl` files stay local unless the user explicitly submits one on the portal.

## Private evaluation site

This static private evaluation page ships with a release ZIP and real SIP reports produced by that ZIP's own CLI. It does not host checkout or collect customer information.

```sh
task release:package
bash apps/web/stage-evaluation.sh bin/release/TeleFlow-0.1.0-darwin-arm64.zip bin/release/pilot
python3 -m http.server 8080 --bind 127.0.0.1 --directory bin/release/pilot
```

Use the archive name from your build and stage it on the platform it targets. Staging fails if an output directory already exists or if any SIP check fails. The staged `release.txt` identifies the original platform-specific archive and its SHA-256.

Preview at `http://127.0.0.1:8080`. Share the staged directory only with approved evaluators. This does not sign or notarize an archive, publish the site, or accept payments.
