import type { Metadata } from "next";
import { PastedPrompter } from "@/components/film/paste-script";

export const metadata: Metadata = { title: "Teleprompter · Teal Tool" };

export default function TeleprompterRunPage() {
  return <PastedPrompter />;
}
