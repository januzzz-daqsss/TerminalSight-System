"""Reset a local TerminalSight administrator password on the terminal PC.

Works offline: it needs access to this PC's Windows account, not email, and it is
not reachable over the network. Run from the repository root:

    .\\.venv\\Scripts\\python.exe -B -m backend.reset_admin_password admin
"""
import argparse
from contextlib import closing
import getpass
from pathlib import Path
import secrets
import sqlite3
import sys

POLICY = ("At least 12 characters, with an uppercase letter, a lowercase letter, a digit "
          "and a symbol (@#$%^&*()_+-=[]{}|;:',.<>/?).")


def reset_admin_password(username, new_password, db_file=None):
    """Set a new password using the server's policy and hashing. Raises ValueError with a readable message."""
    from backend import server  # Imported here: loading the API module takes a few seconds.

    if not server.password_meets_policy(new_password):
        raise ValueError(f"Password does not meet the policy. {POLICY}")
    database = Path(db_file or server.DB_FILE).resolve()
    if not database.is_file():
        raise ValueError(f"Database not found at {database}.")
    salt = secrets.token_hex(16)
    # mode=rw never creates a new, empty database by mistake.
    with closing(sqlite3.connect(database.as_uri() + "?mode=rw", uri=True)) as conn, conn:
        updated = conn.execute("UPDATE admin_users SET password_hash = ?, salt = ? WHERE username = ?",
                               (server.hash_password(new_password, salt), salt, username)).rowcount
    if not updated:
        raise ValueError(f'No administrator named "{username}".')


def main(argv=None, prompt=getpass.getpass):
    parser = argparse.ArgumentParser(description="Reset a TerminalSight administrator password on this PC (offline).")
    parser.add_argument("username", help="administrator ID, for example admin")
    args = parser.parse_args(argv)
    print(POLICY)
    first = prompt("New password: ")
    if first != prompt("Repeat new password: "):
        print("Passwords do not match. Nothing was changed.", file=sys.stderr)
        return 1
    try:
        reset_admin_password(args.username, first)
    except ValueError as error:
        print(f"{error} Nothing was changed.", file=sys.stderr)
        return 1
    print(f'Password for "{args.username}" was reset. Existing sessions must sign in again.')
    return 0


if __name__ == "__main__":
    sys.exit(main())
