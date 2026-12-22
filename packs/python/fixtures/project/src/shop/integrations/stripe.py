import stripe


def charge(amount: float):
    return stripe.Charge.create(amount=amount)
