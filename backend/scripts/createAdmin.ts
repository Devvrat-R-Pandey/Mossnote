import "dotenv/config";
import dns from "node:dns";
import mongoose from "mongoose";
import User from "../src/models/User.js";

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "production") {
    dns.setServers(["8.8.8.8", "1.1.1.1"]);
  }
  if (process.env.ADMIN_SCRIPTS_ENABLED !== "true") {
    throw new Error("Admin scripts are disabled. Set ADMIN_SCRIPTS_ENABLED=true to run this script.");
  }

  const [name, email, password] = process.argv.slice(2);
  if (!name?.trim() || !email?.trim() || !password) {
    throw new Error('Usage: npx tsx scripts/createAdmin.ts "Name" "email" "password"');
  }
  if (password.length < 8) throw new Error("Password must be at least 8 characters.");
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not configured.");

  await mongoose.connect(process.env.MONGO_URI);
  try {
    const existingAdmin = await User.exists({ role: { $in: ["admin", "superadmin"] } });
    if (existingAdmin) throw new Error("An admin already exists. Use promoteUser.ts instead.");
    const existingUser = await User.findOne({ email: email.trim().toLowerCase() });
    if (existingUser) throw new Error("That email already has an account; use promoteUser.ts instead.");

    await User.create({ name: name.trim(), email: email.trim(), password, role: "superadmin" });
    console.info("Superadmin account created.");
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Admin creation failed.");
  process.exitCode = 1;
});
