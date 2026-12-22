from __future__ import annotations

import enum
from dataclasses import dataclass, field
from typing import ClassVar, Generic, TypeVar

T = TypeVar("T")
MAX_LINES = 50
DEFAULT_CURRENCY: str = "EUR"
type Prices = dict[str, float]


class OrderStatus(enum.StrEnum):
    DRAFT = "draft"
    PLACED = "placed"

    @property
    def is_open(self) -> bool:
        return self is OrderStatus.DRAFT


class Entity:
    id: str


@dataclass(frozen=True)
class Order(Entity):
    id: str
    status: OrderStatus = OrderStatus.DRAFT
    lines: list[float] = field(default_factory=list)
    _notes: str = ""
    table: ClassVar[str] = "orders"

    @property
    def total(self) -> float:
        return sum(self.lines)

    @staticmethod
    def new_id() -> str:
        return "order"

    @classmethod
    def draft(cls, order_id: str) -> Order:
        return cls(id=order_id)

    def _is_valid(self) -> bool:
        return len(self.lines) <= MAX_LINES


class Page(Generic[T]):
    class Meta:
        size = 20

    def __init__(self, items: list[T]) -> None:
        self.items = items
        self._cursor = 0

    @property
    def cursor(self) -> int:
        return self._cursor

    @cursor.setter
    def cursor(self, value: int) -> None:
        self._cursor = value
