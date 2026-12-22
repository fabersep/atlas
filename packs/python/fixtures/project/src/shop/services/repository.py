import sqlite3
from typing import Optional

from ..errors import OrderNotFound
from ..models import Order


class OrderRepository:
    def __init__(self, path: str) -> None:
        self.connection = sqlite3.connect(path)

    def find(self, order_id: str) -> Optional[Order]:
        row = self.connection.execute("SELECT id FROM orders WHERE id = ?", (order_id,)).fetchone()
        return Order(id=row[0]) if row else None

    def get(self, order_id: str) -> Order:
        order = self.find(order_id)
        if order is None:
            raise OrderNotFound(order_id)
        return order
