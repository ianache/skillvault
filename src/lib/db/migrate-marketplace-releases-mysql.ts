import { client } from "./index";
import { RELEASES_MYSQL_DDL } from "../marketplace/releases-ddl";

async function migrate() {
  await client.execute(RELEASES_MYSQL_DDL);
  console.log("marketplace_releases ready (MySQL)");
  await client.close();
}

migrate().catch(async (error) => {
  console.error(error);
  await client.close();
  process.exit(1);
});
