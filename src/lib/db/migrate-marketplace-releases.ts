import { client } from "./index";
import { RELEASES_SQLITE_DDL, RELEASES_SQLITE_INDEX_DDL } from "../marketplace/releases-ddl";

async function migrate() {
  await client.execute(RELEASES_SQLITE_DDL);
  await client.execute(RELEASES_SQLITE_INDEX_DDL);
  console.log("marketplace_releases ready (SQLite)");
  await client.close();
}

migrate().catch(async (error) => {
  console.error(error);
  await client.close();
  process.exit(1);
});
