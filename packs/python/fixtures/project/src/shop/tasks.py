from celery import Celery, shared_task

celery_app = Celery("shop")


@celery_app.task(name="receipts.send", bind=True)
def send_receipt(self, order_id: str) -> None:
    with open(f"/tmp/{order_id}.txt", "w") as receipt:
        receipt.write(order_id)


@shared_task
def purge_drafts() -> None:
    pass
