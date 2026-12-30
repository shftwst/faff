// Test support: small shell programs that stand in for `claude` (and for anything else a run needs
// on its PATH), so a whole installed run can be played with no agent harness and no model.

import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Writes a runnable shell program called `name` into `folder`. */
export const program = (folder: string, name: string, body: string): void => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, name), `#!/bin/sh\n${body}\n`);
  chmodSync(path.join(folder, name), 0o755);
};

export const REFUSES_TO_INSTALL = 'echo "Error: marketplace not found" >&2\nexit 1';

/** Installs by copying the plugin into its home, then reports a short session in which the agent quotes the gateway key. */
export const RUNS_A_SHORT_SESSION = `
if [ "$1" = plugin ] && [ "$2" = install ]; then mkdir -p "$CLAUDE_CONFIG_DIR/plugins" && cp -R "$5/plugin" "$CLAUDE_CONFIG_DIR/plugins/faff" && echo '{}'; exit 0; fi
if [ "$1" = plugin ]; then printf '[{"id":"faff@faff","enabled":true,"installPath":"%s"}]\\n' "$CLAUDE_CONFIG_DIR/plugins/faff"; exit 0; fi
session=""
while [ $# -gt 0 ]; do if [ "$1" = --session-id ]; then session="$2"; fi; shift; done
read -r prompt
echo "$LOCAL_API_KEY" > "$QUAL_ARM/note-from-the-agent.txt"
printf '{"type":"assistant","message":{"id":"r1","model":"stand-in","content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"echo %s for KIT-17"}}],"usage":{"input_tokens":1,"output_tokens":2}}}\\n' "$LOCAL_API_KEY"
echo "Warning: this line is not JSON"
if [ -n "$session" ]; then
  for hook in a b c; do printf '{"type":"system","subtype":"hook_started","hook_event":"Stop","hook_id":"%s","session_id":"%s"}\\n' "$hook" "$session"; done
  for hook in a b c; do printf '{"type":"system","subtype":"hook_response","hook_event":"Stop","hook_id":"%s","session_id":"%s","exit_code":0,"outcome":"success","stdout":""}\\n' "$hook" "$session"; done
fi
printf '{"type":"result","subtype":"success","is_error":false,"result":"%s ran with %s","num_turns":1,"usage":{"input_tokens":1},"modelUsage":{}}\\n' "$prompt" "$LOCAL_API_KEY"
`;

/** The file, in the run folder, where the session below notes what it was told about untrusted code. */
export const CHOICE_NOTE = "choice-given-to-the-session.txt";

/** The short session, which first notes the variable the driver sets for the fake forge. The forge is started inside the session and inherits it. */
export const NOTES_THE_CHOICE_FOR_THE_FORGE = RUNS_A_SHORT_SESSION.replace("read -r prompt\n", `read -r prompt\nprintf %s "\${FAFF_E2E_UNTRUSTED_CODE:-unset}" > "$QUAL_ARM/${CHOICE_NOTE}"\n`);

/** A faff command line that accepts every command. */
export const ACCEPTS_EVERY_COMMAND = "exit 0";
