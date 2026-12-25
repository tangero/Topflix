-- České popisy titulů, které je na TMDB nemají: strojový překlad (Claude Haiku)
-- nebo český popis, který na TMDB přibyl později. Samostatná tabulka, protože
-- content.description přepisuje každé uložení Top 10 a novinek.
-- status: czech (z TMDB), translated, failed (zkusí se znovu), no_source (není co překládat)

CREATE TABLE IF NOT EXISTS description_translations (
  tmdb_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('movie', 'series')),
  status TEXT NOT NULL CHECK(status IN ('czech', 'translated', 'failed', 'no_source')),
  description TEXT,
  source_lang TEXT,
  source_text TEXT,
  model TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  llm_at TEXT,
  checked_at TEXT NOT NULL,
  note TEXT,
  PRIMARY KEY (tmdb_id, type)
);
