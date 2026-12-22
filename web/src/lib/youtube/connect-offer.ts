/**
 * Whether Teal asks creators to Connect YouTube. Off until Google approves the OAuth verification
 * for the YouTube scopes: until then no screen, answer or prompt asks for it,
 * and Teal reads channels from public data (My channels) instead. `TEAL_YOUTUBE_CONNECT=1` turns
 * the asks back on. An already connected channel keeps working, and Disconnect stays available.
 */
export function youtubeConnectOffered(): boolean {
  return process.env.TEAL_YOUTUBE_CONNECT?.trim() === "1";
}
