from flask import Blueprint, abort

from ..missing_reports import build_report

admin = Blueprint("admin", __name__)


@admin.route("/reports", methods=["GET", "POST"])
def reports():
    return build_report() or abort(404)


@admin.route("/health")
def health():
    return "ok"
