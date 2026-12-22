"""Print new secret keys for .env: python -m app.keys"""

import base64
import secrets


def main() -> None:
    print(f"ID_HMAC_KEY={secrets.token_urlsafe(48)}")
    print(f"BALLOT_SIGNING_KEY={base64.b64encode(secrets.token_bytes(32)).decode()}")
    print(f"SESSION_SECRET={secrets.token_urlsafe(48)}")


if __name__ == "__main__":
    main()
