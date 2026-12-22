from shop.services import pricing


def test_order_total():
    assert pricing.order_total([1.0, 2.0]) == 3.0
