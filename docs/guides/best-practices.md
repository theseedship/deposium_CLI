> Revision: 2026-04-25

# Best Practices

Tips and recommendations for using Deposium CLI effectively.

## Search Optimization

### Choose the Right Search Mode

| Mode                 | Use When                 | Example                          |
| -------------------- | ------------------------ | -------------------------------- |
| `--vector` (default) | Semantic similarity      | "documents about climate change" |
| `--fts`              | Keyword relevance (BM25) | "error code 500"                 |
| `--graph`            | Relationship queries     | "connected to X"                 |

> `--fuzzy` is not yet supported — it prints a warning and falls back to
> vector search. Use `--vector` (the default) for typo-tolerant matching.

### Combine Modes for Best Results

```bash
# Semantic + full-text (BM25) for comprehensive search
deposium search "machine learning" --vector --fts
```

### Optimize Result Count

```bash
# Quick check (fewer results, faster)
deposium search "query" --top-k 5

# Comprehensive analysis (more results)
deposium search "query" --top-k 50
```

---

## Performance Tips

### Batch Operations

```bash
# Upload multiple files at once
deposium upload-batch "./documents/*.pdf" --space-id "$SPACE_ID"

# For one file, use the same implemented command:
deposium upload-batch "./documents/one.pdf" --space-id "$SPACE_ID"
```

### Use Silent Mode in Scripts

```bash
# CI/CD pipelines — pass --silent per invocation (no global toggle)
deposium search "query" --silent --format json | jq .
deposium upload-batch ./*.pdf --space-id $SPACE --dry-run
```

---

## Self-service Workflows

End-to-end recipes combining the management commands (`space`, `files`,
`api-keys`) with the data commands (`upload-batch`, `search`).

### Onboarding a new corpus

```bash
# 1. Create a dedicated space for the project
SPACE_ID=$(deposium space create "Q1 Reports" \
  --description "Quarterly financial reports" \
  --format json --silent | jq -r '.id')

# 2. Bulk-upload the source documents
deposium upload-batch "./reports/*.pdf" --space-id "$SPACE_ID"

# 3. Verify ingestion succeeded
deposium files list --space "$SPACE_ID" --format json --silent \
  | jq '[.[] | {id, file_name, doc_status}]'

# 4. Sanity-check one document was processed
DOC_ID=$(deposium files list --space "$SPACE_ID" --limit 1 \
  --format json --silent | jq -r '.[0].id')
deposium files check "$DOC_ID"

# 5. Run a smoke search to confirm the corpus is queryable
deposium search "executive summary" --space "$SPACE_ID" --top-k 3
```

### API key lifecycle for CI/CD

```bash
# 1. Mint a scoped read-only key for GitHub Actions
deposium api-keys create \
  --name "github-actions-prod" \
  --scopes "read" \
  --tier pro \
  --format json --silent > /tmp/new-key.json

#    The secret is shown ONCE in the JSON output — save it.
SECRET=$(jq -r '.secret // .key' /tmp/new-key.json)
KEY_ID=$(jq -r '.id' /tmp/new-key.json)

# 2. Push the secret into GitHub repo secrets
gh secret set DEPOSIUM_API_KEY --body "$SECRET"
shred -u /tmp/new-key.json    # nuke the file

# 3. Quarterly: audit which keys exist + their last use
deposium api-keys list

# 4. Rotate before the 90-day mark
deposium api-keys rotate "$KEY_ID" --yes --format json --silent \
  | jq -r '.secret' | gh secret set DEPOSIUM_API_KEY

# 5. Decommission when the project ends
deposium api-keys delete "$KEY_ID" --yes
```

### Inventory cleanup

```bash
# 1. Find empty spaces (no files) — candidates for deletion
deposium space list --format json --silent | jq '.[] | .id' \
  | while read id; do
      count=$(deposium files list --space "$id" --format json --silent \
              | jq 'length')
      [ "$count" = "0" ] && echo "Empty: $id"
    done

# 2. Find failed-status documents to retry or remove
deposium files list --format json --silent \
  | jq '.[] | select(.doc_status == "failed") | .id'

# 3. Bulk-delete stale documents (with confirmation per doc)
deposium files list --format json --silent \
  | jq -r '.[] | select(.created_at < "2025-01-01") | .id' \
  | while read id; do
      deposium files rm "$id"   # interactive confirmation per doc
    done

# 4. Or skip prompts when you're sure (use carefully)
deposium files rm 1234 --yes
```

### Validate a dossier

```bash
# 1. Mint a dedicated user-key for the validation run (CI-grade)
KEY_ID=$(deposium api-keys create --name "validate-batch-$(date +%F)" \
  --scopes "read,write" --tier pro --format json --silent \
  | jq -r '.id')

# 2. Upload the dossier as a space (skip if already provisioned)
SPACE_ID=$(deposium space create "Dossier 89b04" --format json --silent | jq -r '.id')
deposium upload-batch "./dossiers/89b04/*.pdf" --space-id "$SPACE_ID"

# 3. Run validation interactively (HITL prompts collect missing pieces)
deposium validate "$SPACE_ID" --level both

# 4. Or non-interactively in CI — fail-fast on any HITL pause + JSON to stdout
deposium validate "$SPACE_ID" --level both \
  --on-ambiguous fail --json \
  | tee /tmp/validate-report.json \
  | jq '.verdicts.thematic | map_values(.verdict)'

# 5. Resume a paused run (e.g. user uploaded the missing piece manually)
deposium validate "$SPACE_ID" --run-id 12abf-... --level both
```

Notes:

- `--on-ambiguous fail` prevents CI runners from hanging silently on a
  `chat_prompt`. Use it for unattended batch.
- `--json` suppresses the per-event console output and pipes the canonical
  report from `GET /api/v1/reports/<run_id>?format=json` to stdout. The
  SSE stream remains lean (large `chat_history` + N2 evidence stay
  out-of-band).
- Resume is idempotent — re-running `--run-id <existing>` against an
  already-complete run returns the same report.

### Pre-flight health check

```bash
# Run before a long batch job to fail fast on misconfig
deposium health --format json
# Inspect the reported service state; HTTP success alone is not a healthy-stack verdict.
deposium space list --silent --format json | jq 'length' || exit 1

# After checking the returned state and selected space, start the intended work
deposium upload-batch "./big-corpus/*.pdf" --space-id "$SPACE_ID"
```

---

## Security Guidelines

### API Key Management

```bash
# Recommended: env var (kept out of shell history)
export DEPOSIUM_API_KEY="dep_live_..."

# Or store once via the encrypted credentials store (chmod 0600)
deposium auth login
```

### Use a user-key, never a service-key

Deposium issues two key families: user-keys (`dep_live_*` /
`dep_test_*`, provisioned via the web UI) and service-keys
(`dep_svc_*`, issued for server-side inter-process authentication).
**The CLI rejects `dep_svc_*` keys at startup** — service-keys belong
to long-running server processes, not to a human's terminal. A leaked
user-key revokes one user; a leaked service-key compromises the agent
fleet.

If your pipeline imports `DEPOSIUM_API_KEY` from a shared secret store,
verify the upstream value is a user-key before plumbing it through.

### Use .env Files

```bash
# .env (add to .gitignore!)
DEPOSIUM_API_KEY=your-key
DEPOSIUM_URL=https://api.yourcompany.com

# Load it yourself, from a file you trust
set -a; source .env; set +a
deposium search "query"
```

The CLI never reads a `.env` file on its own (since 1.9.3): a file in the
current directory could otherwise choose the server that receives your key.

### TLS Enforcement

```bash
# HTTPS is enforced for non-localhost URLs
DEPOSIUM_URL=https://app.deposium.ai  # Good

# HTTP to non-localhost is rejected by default
# DEPOSIUM_URL=http://app.deposium.ai  # Throws error

# Override for staging/self-signed certs (with warning)
deposium --insecure health
# Or: DEPOSIUM_INSECURE=true deposium health
```

### Encrypted Configuration

Configuration files (`~/.deposium/config.json`, `~/.deposium/credentials.json`)
are encrypted with AES-256-CBC under a key derived from the hostname and
username. This prevents casual reading, not an attacker who can read the files:
file permissions (chmod 0600) are the protection.

---

## Development Workflow

### Testing Changes

```bash
# Run full test suite before committing
npm test

# Run specific test file
npm test -- src/__tests__/auth.test.ts

# Watch mode during development
npm run test:watch
```

### Type Safety

```bash
# Check types before building
npm run typecheck

# Build with type checking
npm run build
```

### Code Style

```bash
# Auto-fix linting issues
npm run lint:fix

# Format code
npm run format
```

---

## Error Handling

### Common Error Solutions

| Error                              | Solution                                          |
| ---------------------------------- | ------------------------------------------------- |
| `Authentication failed`            | Check API key, run `deposium auth`                |
| `Connection refused`               | Verify server URL, check network                  |
| `Insecure HTTP connection refused` | Use HTTPS or pass `--insecure`                    |
| `Rate limit exceeded (429)`        | Wait for Retry-After period, or upgrade plan tier |
| `Timeout exceeded`                 | Check server and network                          |

---

## CI/CD Integration

### GitHub Actions

```yaml
- name: Deposium Search
  env:
    DEPOSIUM_API_KEY: ${{ secrets.DEPOSIUM_API_KEY }}
  run: |
    deposium search "test query" --silent --format json > results.json
```

### Docker

```dockerfile
ENV DEPOSIUM_API_KEY=""
ENV DEPOSIUM_URL="https://app.deposium.ai"
ENV LOG_LEVEL="info"

RUN npm install -g @deposium/cli
CMD ["deposium", "health"]
```

### Kubernetes

```yaml
env:
  - name: DEPOSIUM_API_KEY
    valueFrom:
      secretKeyRef:
        name: deposium-secrets
        key: api-key
```

---

## Interactive Mode Tips

### Current keyboard behavior

Use Up/Down and Enter in selection menus. `deposium` opens the main menu in
CLI 1.7.2+; choose **Exit** to return to the shell. In Chat, enter `/` then Enter
for the local command menu. Live Tab/prefix completion is not implemented yet.

Chat commands include `/help`, `/space`, `/spaces`, `/history`, `/clear`,
`/sources`, `/source [number]`, `/verify` and `/exit`. `/clear` clears in-process
history, not the terminal screen. `/config` is not a chat command; use
`deposium config get` from the shell. Ctrl+C is a local interruption, not proof
that a remote worker or tool stopped. No Ctrl+D exit guarantee is made here.

---

## Output Formats

```bash
# Machine-parseable JSON (ideal for scripts/CI)
deposium search "query" --format json | jq .

# Table (default, human-readable)
deposium search "query" --format table

# Markdown
deposium search "query" --format markdown
```
