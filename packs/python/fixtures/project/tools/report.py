import sys

import helpers
from helpers import banner


def main() -> None:
    print(banner("report"), file=sys.stderr)


if __name__ == "__main__":
    main()
