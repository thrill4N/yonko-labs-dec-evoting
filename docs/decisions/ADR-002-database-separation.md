# ADR-002: Two Physically Separate PostgreSQL Databases

- **Status:** Accepted
- **Decision:** Isolate voter registry data in Project A and anonymous ballots/tallies in Project B using separate database instances, connection pools, credentials, and migration histories.
- **Enforcement:** Startup config (`Settings.validate_security_boundaries`) fails fast if Project A and B URLs match or resolve to the same host/port/database. No cross-DB joins, foreign keys, or shared transactions exist.
