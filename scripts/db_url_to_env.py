"""Splits a postgresql:// connection string into PGHOST / PGPORT / PGUSER / PGPASSWORD / PGDATABASE, tolerating
passwords that contain characters such as @ or $ that were not percent-encoded. Prints KEY=VALUE lines.
Usage:  python3 db_url_to_env.py "$SUPABASE_DB_URL" >> "$GITHUB_ENV" """
import sys
from urllib.parse import unquote

url = sys.argv[1].strip()
if '://' not in url:
    sys.exit('not a connection string')
rest = url.split('://', 1)[1]
cred, hostpart = rest.rsplit('@', 1)          # the LAST @ ends the password
user, password = cred.split(':', 1)
host_port, _, db = hostpart.partition('/')
host, _, port = host_port.partition(':')
db = db.split('?', 1)[0] or 'postgres'
for k, v in (('PGHOST', host), ('PGPORT', port or '5432'), ('PGUSER', unquote(user)), ('PGPASSWORD', password if '%' not in password else unquote(password)), ('PGDATABASE', db)):
    print(f'{k}={v}')
