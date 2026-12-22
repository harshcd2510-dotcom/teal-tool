import { redirect } from "next/navigation";

/** Videos now live inside My Work. */
export default function VideosPage() {
  redirect("/work?type=videos");
}
