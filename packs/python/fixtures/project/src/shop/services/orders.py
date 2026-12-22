from __future__ import annotations

from typing import TYPE_CHECKING

from . import pricing
from ..tasks import send_receipt as queue_receipt

if TYPE_CHECKING:
    from .repository import OrderRepository


class OrderService:
    def __init__(self, repository: OrderRepository) -> None:
        self.repository = repository

    async def place(self, order_id: str) -> float:
        order = self.repository.get(order_id)
        total = pricing.order_total(order.lines)
        queue_receipt.delay(order_id)
        return total
