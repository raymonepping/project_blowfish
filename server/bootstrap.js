// server/bootstrap.js
import dotenv from "dotenv";

// Silence dotenv's own console noise
dotenv.config({ override: true, quiet: true });

// Now load the real server after env is ready
await import("./index.js");
