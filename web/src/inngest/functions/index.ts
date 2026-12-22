import { creditHoldSweep } from "./credits";
import { catalogRefreshDaily, channelConnected, catalogSync } from "./catalog";
import {
  analyticsRetention,
  brainRecompute,
  captionsPull,
  reportingEnsureJobs,
  reportingImportReach,
  reportingImportReachDaily,
  videoMatchPublished,
} from "./jobs";
import { videoProduceRun } from "./produce";
import { accountR2Purge, accountR2PurgeSweep, youtubeDataPurgeDaily } from "./privacy";
import { youtubeCachePurgeDaily } from "./cache-purge";
import { libraryChannelIngest, libraryIngestWheel } from "./library-ingest";

export const functions = [
  channelConnected,
  catalogSync,
  catalogRefreshDaily,
  analyticsRetention,
  reportingEnsureJobs,
  reportingImportReach,
  reportingImportReachDaily,
  captionsPull,
  brainRecompute,
  videoMatchPublished,
  videoProduceRun,
  libraryChannelIngest,
  libraryIngestWheel,
  creditHoldSweep,
  accountR2Purge,
  accountR2PurgeSweep,
  youtubeCachePurgeDaily,
  youtubeDataPurgeDaily,
];
