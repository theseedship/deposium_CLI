# Deposium CLI roadmap

> Revised 2026-12-24, with 3.4.0. The [changelog](docs/CHANGELOG.md) lists what has shipped.

**Goal of the next versions:** send a whole folder, from one file to several thousand, know what it
costs before it starts, and get documents that can be searched.

Milestones are done in order. A milestone is finished when its check passes, not when its code is
merged. Version numbers are targets.

| #   | Milestone               | Where        | Status      |
| --- | ----------------------- | ------------ | ----------- |
| 0   | Prove one real upload   | No code      | Started     |
| 1   | Truthful uploads        | CLI 3.3.0    | Done        |
| 2   | Searchable after upload | Server       | Built       |
| 3   | Thousands of files      | CLI 3.3.0    | Built       |
| 4   | Load test               | Server + CLI | Next        |
| 5   | Files over 10 MB        | Server + CLI | Needs 2     |
| 6   | Daily management        | CLI 3.5.0    | Independent |
| 7   | Download                | Server + CLI | Independent |

## 0. Prove one real upload

Upload one PDF, one Word file and one text file to a test space. Follow each one until `search`
finds a sentence from it, then delete it.

- [x] Text and Markdown, on 2026-12-24: charged the announced price, indexed about 17 seconds after
      the upload, found by `search` within 3 minutes, and no longer found after the deletion.
- [ ] PDF and Word.

**Check:** the time and cost of each step are written down, and nothing is left after the deletion.

## 1. Truthful uploads (3.3.0)

- [x] A refused file makes the command fail, with a non-zero exit code.
- [x] The default space applies to uploads, as it does to `search`.
- [x] `--dry-run` applies the same limits as a real upload.
- [x] Unsupported and empty files are named before anything is sent.
- [x] `files upload` sends one file or several. `upload-batch` keeps working.
- [x] `--format json` gives one result per file.
- [x] `files rm` accepts several IDs.

**Check:** a script can tell from the exit code and the JSON which files were stored.

## 2. Searchable after upload (server)

- [x] An uploaded document is indexed without opening the app, when the account's automatic indexing
      is on.
- [x] One request returns the indexing status of many files.
- [x] Sending the same file again after a lost connection creates no duplicate and no second charge.
- [x] The credit balance and the cost of an upload can be read with an API key.

**Check:** the scenario of milestone 0 passes from the command line alone.

## 3. Thousands of files (3.3.0)

- [x] `files upload ./folder`, subfolders included, sent in groups.
- [x] Before sending: number of files, estimated cost, credit balance, and a confirmation.
- [x] `--max-cost` stops before a budget is exceeded.
- [x] A local journal: the same command after an interruption sends only what is missing.
- [x] When credits run out, the upload stops cleanly and resumes after a top-up.
- [x] Files already sent are recognized by their content.
- [x] Retries follow the delay the server asks for.
- [x] `--wait` follows the indexing until the end (3.4.0).
- [x] A final report: sent, already there, refused and why.

**Check:** 1,000 files, interrupted twice, end with 1,000 documents, no duplicate and the announced
cost.

## 4. Load test

100, then 1,000, then 5,000 files on a test server.

**Check:** no file is lost or left without a status, and another account's single file is still
indexed in a normal time.

## 5. Files over 10 MB

- [ ] Send large files without loading them in memory, up to the limit of the server.

**Check:** a 100 MB file is sent, and memory use stays flat.

## 6. Daily management (3.5.0)

- [ ] `space delete`, with the name typed as confirmation.
- [ ] `space members`: list, add, change a role, remove.
- [ ] Completion with Tab for bash, zsh, fish and PowerShell.
- [ ] Profiles: several servers or accounts, chosen with `--profile`.

## 7. Download

- [ ] The server accepts an API key for downloads.
- [ ] `files download`, for one file or a whole space.

## Ideas, not planned

Connector commands, hooks before and after a command, a configuration file per project, output
templates, a full-screen interface, an offline mode.
