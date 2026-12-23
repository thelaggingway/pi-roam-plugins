# Instabox

I’m an InstaBox Ambassador in a personal capacity and receive compute credits.

Your instabox account as a full-page app, on par with the `instabox` CLI. The views started from [instabox-alternative-ui](https://github.com/entrptaher/instabox-alternative-ui); the code is its own, written against instabox's public OpenAPI document.

- **Sign-in is the CLI's.** The app reads `~/.config/instabox/credentials.json` and renews it by running `instabox whoami`. Signed out, one press runs `instabox login` on Pi's server and shows the page and code to enter. Until then the app shows demo data and says so. There is no API-key form. `INSTABOX_API_URL` changes the API.
- **All commands** has every command of the CLI on this device as a form: its arguments, every flag, its input, the line it makes, and what it printed. The list is read from the CLI itself (`cli-help.ts`), so a command or flag it gains is there after an update, with nothing to change here. On a machine's page the same tab has the commands that take a machine, filled in. A run goes on when you leave the page; Stop interrupts it. `ssh`, `mosh`, `mcp start` and `computer-use mcp` need a terminal, so they give the line to copy.
- **The other tabs** are the everyday part of that, drawn by hand over the same service and sign-in.
- **Machines:** create from a template or snapshot, start, pause, stop and delete, several at once; metrics, logs, files, processes and disks; run a command and read what ran before; SSH commands, published ports (public unless you pick a secret link; a private one is made public with a press, its address kept); name, labels, size, limits, network; copy, and go back to a snapshot.
- **Workspace:** Secrets (one or a whole `.env`, and which machine gets which), snapshots, ports, CI jobs, usage with the plan and a spend cap, members and invites, apps with access and signed-in devices, webhooks with their deliveries, identities. API keys are intentionally excluded (both from Workspace and from **All commands**) so keys stay on the official instabox dashboard.
- **Owner only.** Nobody else on the Pi can open it. The server sends the operations of `operations.ts` alone and takes tokens out of every answer, except the ones the API shows once: a webhook's secret, an SSH command, a private port's link.
- **What wakes a machine.** Commands, files, processes and disks run in the machine and would resume a paused one: the server refuses them unless it runs. The list, metrics and logs wake nothing.
- **Pi's own machine** can't be stopped, paused, deleted, restored, restarted by a resize, limited in its run or cut off the network from here.
- **Secrets** can be edited: delivery and hosts are filled in, the value is typed again, since instabox shows a saved one to nobody.
- **A line may not name another server** (`--server`, `--ca-cert`): the sign-in would go to it.
