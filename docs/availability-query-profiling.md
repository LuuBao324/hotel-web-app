# Profile an availability cache miss

## Measured result

PostgreSQL 18.7 on local Docker, six room types, 87,607 booking-night rows,
three nights from 27 to 30 December 2026, and two guests. The same database
and request produced identical room results before and after. The baseline code was commit 9e70238.

| Measurement                           |    Before |     After |
| ------------------------------------- | --------: | --------: |
| Availability loader median            | 89.040 ms | 13.876 ms |
| Inventory query median execution      | 74.451 ms |  0.118 ms |
| Booking-night rows read by that query |    87,607 |         3 |
| Shared buffer hits for that query     |     6,140 |        34 |
| SQL reads per loader call             |         5 |         5 |

Prisma generated a grouped booking-night subquery before joining the 18
requested inventory rows. The outer date condition left the subquery scanning
and aggregating historical nights. Adding the same date range inside the nested
count lets PostgreSQL use the existing partial index on active booking nights.
Both plans recorded zero shared blocks read from storage in the measured run.

## Reproduce locally

Open a dedicated PowerShell window at the repository root with Docker Desktop running and backend
dependencies installed. This uses a separate PostgreSQL container with
fictional guests and a temporary loopback port.

```powershell
$profileDb = 'serein-availability-profile'
docker run --rm --detach --name $profileDb -e POSTGRES_DB=availability_profile -e POSTGRES_PASSWORD=local_profile -p 127.0.0.1::5432 postgres:18.7-bookworm
docker exec $profileDb pg_isready -U postgres -d availability_profile
```

Wait for PostgreSQL to report “accepting connections” before continuing.
The connection string below belongs to this disposable container.

```powershell
$profilePort = (docker port $profileDb 5432/tcp).Split(':')[-1]
$env:DATABASE_URL = "postgresql://postgres:local_profile@127.0.0.1:$profilePort/availability_profile"
$env:NODE_ENV = 'development'
$env:STAFF_JWT_SECRET = 'availability-profile-local-fixture-not-a-production-secret-00000000000'
npm.cmd --prefix backend run db:migrate
npm.cmd --prefix backend run db:generate
npm.cmd --prefix backend run db:seed
Get-Content -Raw backend/scripts/profile-availability-data.sql |
    docker exec -i $profileDb psql -X -v ON_ERROR_STOP=1 -U postgres -d availability_profile
```

The fixture adds four fictional bookings per room type per day for 3,650
historical days, a few upcoming bookings and one maintenance block.
`ANALYZE` updates the planner statistics after the import.

Choose three upcoming nights in the hotel timezone. Save the baseline before
editing the query and run the same command again after the change, with the same
dates and database.

```powershell
$hotelToday = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId(
    [DateTimeOffset]::UtcNow, 'SE Asia Standard Time'
).Date
$checkIn = $hotelToday.AddDays(2).ToString('yyyy-MM-dd')
$checkOut = $hotelToday.AddDays(5).ToString('yyyy-MM-dd')
Push-Location backend
node --import tsx scripts/profile-availability.mjs $checkIn $checkOut 2
Pop-Location
```

The profiler calls the same loader as a Redis miss. It captures the actual
SQL and bound parameters produced by Prisma, then sends
`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` for the captured reads. It reports
the median of 31 loader calls after five warmups and the median of 11
executions per SQL statement after one warmup.

Read the output in this order.

1. Compare the room result to check prices, available counts and stay dates.
2. Find the statement with the highest median execution time.
3. Inspect its plan. Compare `Actual Rows`, `Actual Loops`,
   `Shared Hit Blocks` and `Shared Read Blocks`.
4. Re-run with the same fixture and dates after making one query change.

The loader timing includes Prisma and its PostgreSQL round trips. The individual
plan timings measure execution on PostgreSQL. A Redis hit, HTTP, production
traffic and cold-storage performance require separate measurements.

Stop the temporary database in the same PowerShell session when you finish.

```powershell
docker stop $profileDb
Remove-Item Env:DATABASE_URL
```
