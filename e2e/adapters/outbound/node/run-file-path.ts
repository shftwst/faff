// Turns a RunFile into a path on this machine.

import path from "node:path";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";

export const pathOf = (file: RunFile): string => path.join(file.runFolder, ...file.path.split("/"));
