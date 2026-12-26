// DDL de la tabla de releases del marketplace público (C04).
// Una fila = una propuesta de promoción de un tag vX.Y.Z de skillcatalog a canal `public`.
export const RELEASES_SQLITE_DDL = `CREATE TABLE IF NOT EXISTS marketplace_releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL DEFAULT 'public',
  tag TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  proposed_by_id TEXT NOT NULL,
  proposed_by_handle TEXT,
  decided_by_id TEXT,
  decided_by_handle TEXT,
  decision_comment TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER
)`;

export const RELEASES_SQLITE_INDEX_DDL =
  "CREATE INDEX IF NOT EXISTS idx_marketplace_releases_channel_status ON marketplace_releases (channel, status, decided_at)";

export const RELEASES_MYSQL_DDL = `CREATE TABLE IF NOT EXISTS marketplace_releases (
  id INT AUTO_INCREMENT PRIMARY KEY,
  channel VARCHAR(20) NOT NULL DEFAULT 'public',
  tag VARCHAR(40) NOT NULL,
  commit_sha CHAR(40) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  proposed_by_id VARCHAR(255) NOT NULL,
  proposed_by_handle VARCHAR(255),
  decided_by_id VARCHAR(255),
  decided_by_handle VARCHAR(255),
  decision_comment TEXT,
  created_at INT NOT NULL,
  decided_at INT,
  INDEX idx_marketplace_releases_channel_status (channel, status, decided_at)
)`;
