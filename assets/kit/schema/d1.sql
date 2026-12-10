-- moderation_events：一次审核一行，保留 24 个月
-- 原则：不存原图/原视频，只存分数、类别、hash
CREATE TABLE IF NOT EXISTS moderation_events (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id            TEXT,
  user_id           TEXT,
  stage             TEXT NOT NULL,      -- input_text | input_image | output_frame | ugc_text | csam | takedown
  provider          TEXT NOT NULL,
  model             TEXT NOT NULL,
  categories        TEXT,               -- JSON 数组
  scores            TEXT,               -- JSON
  verdict           TEXT NOT NULL,      -- allow | review | block
  action            TEXT NOT NULL,
  reason            TEXT,
  sampling_complete INTEGER,            -- 视频抽帧是否完整：1/0/NULL
  content_hash      TEXT,               -- SHA-256，不存原文件
  latency_ms        INTEGER,
  created_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_me_created ON moderation_events(created_at);
CREATE INDEX IF NOT EXISTS idx_me_job     ON moderation_events(job_id);
CREATE INDEX IF NOT EXISTS idx_me_verdict ON moderation_events(verdict, created_at);

-- 保留策略：每天删 24 个月前的行（用 Cron 调，不要在请求里跑）
DELETE FROM moderation_events WHERE created_at < strftime('%s','now') - 63072000;

-- 账号封禁联动：累计 3 次 block 自动置 blocked
CREATE TABLE IF NOT EXISTS user_status (
  user_id     TEXT PRIMARY KEY,
  status      TEXT NOT NULL DEFAULT 'active',  -- active | blocked
  blocks      INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL
);
