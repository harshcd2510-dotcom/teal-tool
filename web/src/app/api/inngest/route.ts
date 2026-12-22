import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { functions } from "@/inngest/functions";

// Produce runs its stages in one Inngest step; serverless hosts cut a request at this many seconds
// (Vercel Hobby and Pro allow 300 with Fluid compute). Long-lived Node servers ignore it.
export const maxDuration = 300;

export const { GET, POST, PUT } = serve({ client: inngest, functions });
