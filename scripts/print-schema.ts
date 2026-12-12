import { writeFileSync } from "node:fs";
import { lexicographicSortSchema, printSchema } from "graphql";

// Importing the schema resolves these at load. Nothing here calls Supabase or a
// database, so placeholders are enough (same as scripts/lib/verify.ts).
process.env.SUPABASE_URL ??= "http://127.0.0.1.invalid";
process.env.SUPABASE_SECRET_KEY ??= "unused";

const { schema } = await import("../src/schema/index.js");

// Sorted so the file only changes when the schema does.
writeFileSync("schema.graphql", printSchema(lexicographicSortSchema(schema)) + "\n");
