# InstaBox Fleet

Open **Fleet** (`Alt+B`) to see managed VMs, linked threads and active leases. Set the default template, snapshot and idle suspension time in the [dashboard](../docs/screenshots/fleet.png).

I’m an InstaBox Ambassador in a personal capacity and receive compute credits.

Standalone, zero-fork Pi Roam 1.10.0 execution-machine provider plugin (`fleet.instabox`) that registers InstaBox cloud sandboxes as first-class Pi Roam execution machines (`Machine` v1) while keeping model workers, OAuth tokens, Bifrost keys, and Durable session stores strictly on the Pi Roam host.

## Native Pi child placement

- In Ascend Home, New or a nested New session, choose **Run in InstaBox VM**. A dedicated box is for one thread. For trusted collaborators, choose **New shared VM · Git worktree** from a snapshot with a committed repo, or select an existing shared machine. Specify the absolute checkout root at or below the configured VM workspace (normally `/data/workspace`). Its parent must be writable. Files on the host are not copied.
- In a host-side ACP thread, use **Delegate** and approve a native Pi preset or **Send to Pi** and select a new native thread. Choose a dedicated box, create a shared VM from the Fleet default snapshot, or reuse a shared VM. The ACP program stays on the host; these controls do not require Local tools or forward host credentials to the VM. Review Fleet's snapshot and any configured VM secrets separately.
- In an exclusive owner Pi session, use `fleet_instabox__create_box` for a dedicated machine. On a shared VM use `fleet_instabox__prepare_worktree` once per child with its machine ID and optional VM repo path. Use the returned machine and folder as a private session’s folder location with `pi__sessions__session__make`. An agent needs live Work permission and exclusive ownership, rechecked during preparation. No automatic fallback to host or main checkout.
- Each worktree starts at committed HEAD on its own `pi/<uuid>` branch. This separates edits, **not** permissions, processes or secrets. Use dedicated boxes for independent trust boundaries. Worktrees persist; review changes and remove finished checkouts with Git before requesting VM cleanup. If a launch fails or is revoked mid-flight, check Fleet, sessions and `git worktree list` before retrying: a paid machine or checkout may already exist.

## Inline machine references

With Context Hub enabled, type `@instabox` or at least two characters of a registered machine name in Pi or ACP. Choose the **InstaBox devices** result. For example, **Sleeping Box** inserts `@instabox:sleeping-box`. The owner-only picker reads the Pi directory, not a remote cloud inventory. A VM not registered in Pi won't appear. Hidden registrations are excluded. Names that normalize to the same slug or have no usable slug get a Pi thing ID suffix. Renaming a machine can change its reference.

This is editable text, not an execution target, credential or wake command. The similarly named `@executor:instabox` refers to the Executor app, not a machine. Use Fleet for lifecycle operations.

## Architecture & Safety Guarantees

- **Strict passive vs. authorized-wake boundary:**
  - Server `MachineHosts.connect()` and worker `MachineEnvs.env()` are **strictly passive** and NEVER auto-wake a suspended, stopped, or quarantined VM. Opening transcripts, searching, listing machines, checking prompts, or restarting Pi Roam triggers **zero unintended resumes**.
  - Waking happens ONLY via:
    1. Explicit owner `wake()` action in the UI / contract, OR
    2. Authorized VM-bound tool execution through the worker `HarnessPlugins` `hook(ToolTask, { beforeTool, afterTool })`, which checks the VM-bound tool allowlist, verifies live `work` grant and one-session-per-box ownership, performs a single-flight locked resume + readiness wait, acquires an idempotent activity lease (`PUT /v1/machines/{id}/activity-leases/{taskId}`), and releases the lease on completion/error/abort.
  - Calling `pause()` bumps the machine's `generation`, removes temporary SSH configs, closes server keeper connections (`reconnectMachine`), and invalidates worker connection caches before suspending the VM.
- **Owner-controlled SSH launcher & automatic `pi-env` deploy:**
  - Uses Pi Roam's official `sshConnection` + `piEnvDaemons` (with `local-loopback` fallback for tests) to detect the remote Linux arch, upload & SHA-256-verify `pi-env` automatically on first connect, and launch `pi-env serve --token <hex>` noninteractively without a PTY.
  - Short-lived SSH gateway tokens are written only into a `0600` temporary SSH config file (`User <token>`) and are NEVER placed in `ssh -l` argv, `SshAddress`, display names, or SQLite.
  - Always enforces `StrictHostKeyChecking yes` with a per-machine `0600` `UserKnownHostsFile` populated from InstaBox `connection-info` `hostTrust` (matching the CA certificate principal such as `ssh.instabox.sh` for `@cert-authority` trust, or per-machine `HostKeyAlias` for raw pinned keys — never `StrictHostKeyChecking=no`).
  - Optional InstaBox REST API keys (`X-API-Key`) are stored encrypted in Pi Roam's server-only `Secrets` vault and zeroed immediately after each request.
- **Shared multi-thread or dedicated single-session modes:**
  - Defaults to **`universal`** template (with preset picker + optional `key=value` labels) and **Shared multi-thread mode (`boundSessionId: "*"`)** so parent/child threads and parallel Swarm git worktrees can share one sandbox concurrently while per-task activity leases track every active tool.
  - Optional **Dedicated mode** enforces strict one-session-per-box ownership via dedicated SQLite indexes and server-side cross-session rejection, toggleable anytime in Machine Settings.
- **Fail-closed deletion journal & 48-hour safety gate:**
  - Machine metadata and an append-only deletion journal live in dedicated SQLite tables outside removable Roam Things. Deleting or archiving the Roam Thing marks the record orphaned and journals `roam_thing_deleted_orphaned` — it **never** cascades to `DELETE /v1/machines/{id}`.
  - Cloud deletion defaults to **audit-only mode** (`deletionArmed: false`). Even when armed, `requestDelete` fails closed unless the machine is explicitly settled (`settle`), past its configurable grace window (default 48h), has zero active leases, passed `verifyCleanup` (zero dirty files, untracked files, stashes, unpushed commits/branches, or detached unpushed HEAD), and matches `X-Confirm-Delete: <immutableMachineId>`.

## Production Deployment on Pi Roam 1.10.0

1. **Install Pi Roam 1.10.0** (official release channel):
   ```sh
   curl -fsSL https://pi.dev/roam/install.sh | sh -s -- --no-enroll --yes
   ```
2. **Authenticate the host** using either:
   - Local `instabox` CLI sign-in (`instabox login`), OR
   - A scoped InstaBox API key stored in Pi Roam's encrypted `Secrets` vault via **Your preferences → InstaBox Fleet** (or the seeded **InstaBox Fleet** thing Settings).
3. **Install and apply the plugin:**
   ```sh
   pi-roam plugin install /path/to/pi-roam-fleet-instabox --yes
   pi-roam apply
   ```
4. **Configure SSH gateway host trust** before connecting to production boxes:
   - Populate the `known_hosts` file configured in **InstaBox Fleet** settings (default `<dataDir>/fleet-instabox/known_hosts`) with the verified InstaBox SSH gateway host key or `@cert-authority` line under `fleet-instabox-<cloudMachineId>`.
   - Verify `pi-env` is installed on your snapshot/template at `~/.local/share/pi/tools/pi-env`.

## 1-Box SSH Gateway Canary Checklist (Before Arming Deletion)

Keep **Arm cloud deletion** OFF (default audit-only mode) until every check below passes on a single canary sandbox:

1. **Attach/provision 1 canary box** with `autoSuspendSeconds: 600` (10m) and confirm `cloudState: running`, `status: ready`.
2. **Verify `pi-env` over the SSH gateway:** run a shell command and file read inside a session bound to the canary box; confirm `ps aux` shows no bearer token in `ssh` argv and temp SSH configs are mode `0600`.
3. **Verify passive zero-wake:** click **Pause**, wait for `suspended`, open transcripts, switch tabs, refresh the browser, and restart Pi Roam (`pi-roam restart`). Confirm the canary box stays `suspended` with **0 resumes**.
4. **Verify authorized `beforeTool` wake:** issue a coding tool call (`bash` or `read`) in the bound session. Confirm the box wakes once, executes the tool, and drops `activeLeaseCount` back to `0`.
5. **Verify fail-closed cleanup quarantine:** create an untracked file in `/data/workspace` and click **Verify cleanup**. Confirm the box transitions to `quarantined` and refuses deletion. Remove the file, click **Reopen**, **Settle**, and **Verify cleanup** again to confirm `cleanupStatus: clean`.
6. **Verify audit-only dry run:** click **Delete cloud VM** while disarmed and confirm the UI reports `audit_only_mode` and the VM remains intact.
7. **Arm deletion** only after steps 1–6 pass cleanly.

## Pi Roam 1.10.0 Contract Caveats

- **Initial session placement (`placedLocation`):** When creating a brand-new session with a starting `location` on an `InstaboxMachineKind`, Pi Roam's `SessionWorkspace.making` calls `placedLocation()`, which connects to the machine once to canonicalize the folder path. Create the session while the sandbox is running (or create without an initial location); once placed, pausing/auto-suspending the sandbox remains completely passive on all subsequent reads and restarts.
- **Asynchronous `deleted` hook:** Pi Roam runs a Thing kind's `deleted` cleanup hook asynchronously right after `Things.remove` commits. The orphan journal entry (`roam_thing_deleted_orphaned`) lands immediately after the delete job executes.

## Development and verification

Follow the [repository setup](../README.md#development--local-checks) before running the [test suite](../docs/TESTING.md). Never run npm install while the release packages are linked.
