from fastapi import APIRouter, WebSocket

from ..services.orders import OrderService
from shop.services.repository import OrderRepository

router = APIRouter(prefix="/orders")


@router.post("/{order_id}/place", status_code=201)
async def place_order(order_id: str) -> float:
    service = OrderService(OrderRepository("shop.db"))
    return await service.place(order_id)


@router.websocket("/live")
async def live(socket: WebSocket) -> None:
    await socket.accept()
