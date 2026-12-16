import "dotenv/config";
import dns from "node:dns";
import mongoose from "mongoose";
import User from "../src/models/User.js";
import type { UserRole } from "../src/models/User.js";

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "production") {
    dns.setServers(["8.8.8.8", "1.1.1.1"]);
  }
  if (process.env.ADMIN_SCRIPTS_ENABLED !== "true") {
    throw new Error("Admin scripts are disabled. Set ADMIN_SCRIPTS_ENABLED=true to run this script.");
  }

  const [email, roleArgument] = process.argv.slice(2);
  if (!email?.trim() || !["superadmin", "admin", "editor"].includes(roleArgument)) {
    throw new Error("Usage: npx tsx scripts/promoteUser.ts <email> <superadmin|admin|editor>");
  }
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not configured.");

  await mongoose.connect(process.env.MONGO_URI);
  try {
    const user = await User.findOneAndUpdate(
      { email: email.trim().toLowerCase() },
      { role: roleArgument as UserRole },
      { new: true }
    ).select("email role");
    if (!user) throw new Error("No account found for that email.");
    console.info(`Updated role for ${user.email}: ${user.role}.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Role update failed.");
  process.exitCode = 1;
});
