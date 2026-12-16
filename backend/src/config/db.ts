// Opens the MongoDB connection used by the API process.
import mongoose from "mongoose";
import Note from "../models/Note.js";

export const connectDB = async (): Promise<void> => {
  try {
    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is not set.");
    }
    await mongoose.connect(process.env.MONGO_URI as string);
    await Note.syncIndexes();
  } catch (error) {
    console.error("MongoDB connection failed:");
    console.error(error);
    throw error;
  }
};
