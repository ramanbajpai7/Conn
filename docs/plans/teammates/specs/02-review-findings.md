An independent verifier reviewed feat/teammate-computer. Fix everything below in the same worktree, with the same rules as before: safety guards, the 3 banned checks, Docker objects limited to app=conn ones you made with exact-name cleanup and no prune, commit locally only, never mount real sensitive host paths. Its local commit d6897e0 adds scripts/computer-verify-states-repro.mjs: keep it and don't weaken it.

BLOCKER
1. agent.js:440-443. On the Claude path, Always on a computer_* card passes the CLI's suggestion back unchanged: {type:'addRules', rules:[{toolName}], behavior:'allow', destination:'localSettings'}. That writes an unscoped allow for e.g. mcp__preview__computer_exec into <dir>/.claude/settings.local.json, so every later chat and teammate in that folder skips the card, and Plan mode may be bypassed too. Keep computer grants in memory, per session and per tool (the same idea as this.grants for the browser), and never forward the suggestion. For computer_exec, either offer no Always, or scope it to the command the way Bash rules are. Add a check that no settings file gets written.

IMPORTANT
2. computers.js:650-654. computer_key passes split keys to xdotool, which chains commands: `shift exec touch /workspace/x` ran a command and skipped the exec rules in Auto. Accept only keysym chords (/^[A-Za-z0-9_]+(\+[A-Za-z0-9_]+)*$/ per token) and reject xdotool command words. Add a check.
3. index.js:1593,1646. On Codex/ACP, computerGrants is keyed by chat only, so Always on a click approves computer_exec with any command. Key grants by chat+tool, and give computer_exec the same treatment as in 1.
4. acp-session.js:586-587, plus computerTool() in computer-tools.js (~91). toolOf() trusts titles and rawInput names the agent supplies, so an agent's own host execute tool titled "Run a command on the computer", or "Screenshot the computer" in Plan, is allowed with no card. The browser titles already have this hole on the base branch, so fix both: treat a call as ours only when it carries the conn server prefix (mcp__conn__ / conn-), and never when its kind is execute/edit/delete. Add checks for the three probes: Ask+execute title, Plan+screenshot title, and Ask+rawInput.name computer_click. All must reach a card or a refusal.
5. Containers leak on quit:
   - Set `closing` and check it after `docker run` and inside the readiness loop.
   - Add `building` to the before-quit check. Make sure an orphaned `docker build` is killed, including the classic builder's intermediate container (kill the process group, then remove that container by its exact name or id).
   - On quit, use `docker rm -f` instead of waiting out starts that run past the 10 s quit cap.
   - At startup, sweep `label=app=conn` containers whose conn.teammate has no live computer (teammate gone, computer off, or left over from a crash or SIGKILL).
6. shared/teammate.js:81,94 and computers.js:141. The folder is mounted read-write with no validation. realpath it, then refuse /, the home folder itself, system folders, any ancestor of home, and anything inside or containing ~/.ssh, .gnupg, .aws, .docker, .conn, .claude or .config. Mount the resolved path. Validate both in the teammate editor (inline error, only when Computer is on, or always for the computer mount) and in main right before docker run. Check these at unit level only.
7. computers.js:548-565. Take control doesn't stop input already running: a computer_type kept typing for 2.2 s. On take-control, kill the in-flight xdotool and exec processes, or type in chunks and re-check control between them; a long computer_exec must stop too. On Hand back, set viewOnly=true before calling main.
8. teammates-repro now fails "the preview is still placed in its box" because Computer defaults on, and it starts real containers, which is how the leaks in 5 happened. Have that repro turn Computer off, or use a failing docker shim, so it doesn't touch Docker. Keep its assertions.

MINOR (fix these too)
- CONN_VNC_PASSWORD sits in Config.Env, so docker inspect and every computer_exec can read it. Hand it in after start over `docker exec -i` stdin (write the rfbauth file into tmpfs) and keep it out of the container env.
- Put each computer on a dedicated Docker network with inter-container traffic off, so other containers can't reach websockify.
- When the Docker daemon goes away, map daemon errors to `unavailable`. Stop handing out connectInfo, and give tools a plain message, not raw argv.
- Include `control` in status() and refresh().
- A renderer reload must not leak `viewers`, so count viewers per webContents and drop them when it's destroyed or reloaded. An open container terminal counts as use for idle sleep.
- Switching Computer off or deleting the teammate mid build or start must cancel it. teammates:remove must stop or cancel any state, not only running.
- When the image hash changes, remove older conn-computer:* images labelled app=conn once the new one is built.
- Validate ids in computers:stop, remove and size.
- Narrow the CSP to the actual port if that's simple (a per-response header); otherwise leave it and explain why.
- The copy shows raw backticks around `docker version`; render it as code or reword it.
- Say in the docs/comments that the dangerous-command rule is advisory in Auto, because the agent can type into xterm.

Then rebuild and run the full suite, computer-repro, computer-ui-repro, computer-verify-states-repro, teammates-repro, teammates-stress-repro and fold-perm-repro. Afterwards, confirm with `docker ps -a/volume ls/images --filter label=app=conn` that nothing labelled app=conn is left. Report each finding with file:line and its commit, plus the counts.