"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { disconnectYouTubeAction } from "@/app/actions";

function ConfirmButton() {
  const { pending } = useFormStatus();
  return (
    <button className="btn-danger" disabled={pending}>
      {pending ? "Disconnecting…" : "Disconnect"}
    </button>
  );
}

/** Settings and Account → Disconnect YouTube. One click to ask, one to confirm; Connect YouTube undoes it. */
export function DisconnectYouTubeButton() {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="btn-ghost" onClick={() => setAsking(true)}>
        Disconnect
      </button>
    );
  }
  return (
    <form action={disconnectYouTubeAction} className="disconnect-youtube">
      <p>Teal deletes what it read from YouTube. Your Videos stay.</p>
      <ConfirmButton />
      <button type="button" className="btn-ghost" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </form>
  );
}
