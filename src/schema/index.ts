import { builder } from "./builder.js";
import { guardSuspendedWrites } from "../lib/moderation.js";

// Import all types to register them
import "./types/index.js";

// Import all queries to register them
import "./queries/index.js";

// Import all mutations to register them
import "./mutations/index.js";

// Build and export the schema
// Refuses writes from suspended people
export const schema = guardSuspendedWrites(builder.toSchema());
