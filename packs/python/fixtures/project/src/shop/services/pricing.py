_RATES = {"EUR": 1.0}


def order_total(lines: list[float], currency: str = "EUR") -> float:
    return _convert(sum(lines), currency)


def _convert(amount: float, currency: str) -> float:
    try:
        return amount * _RATES[currency]
    except KeyError as error:
        raise ValueError(currency) from error
