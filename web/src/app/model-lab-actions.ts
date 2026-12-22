"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { modelLabEnabled, writeLabChoice } from "@/lib/llm/model-lab";

/** Developer Model Lab: one pick for the whole app (Produce, Tools, Doctor, Avatar). */
export async function setLabModelAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id || !modelLabEnabled()) return;
  writeLabChoice(String(formData.get("model") ?? "auto"));
  revalidatePath("/", "layout");
}
