class ShopError(Exception):
    """Base class of the shop's errors."""


class OrderNotFound(ShopError):
    def __init__(self, order_id: str) -> None:
        super().__init__(order_id)
        self.order_id = order_id
