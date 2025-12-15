// controllers/admin.ledger-entries.controller.js
import mongoose from "mongoose";
import LedgerEntry from "../models/ledger-entry.model.js";
import Payment from "../models/payment.model.js";
import User from "../models/user.model.js";
import Cliente from "../models/client.model.js";

const toInt = (v, d = undefined) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const toFloat = (v) => {
  if (v === "" || v == null) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const toBool = (v, def = false) => {
  if (typeof v === "boolean") return v;
  const s = String(v).toLowerCase();
  if (["1", "true", "yes"].includes(s)) return true;
  if (["0", "false", "no"].includes(s)) return false;
  return def;
};
const isObjectIdLike = (s) => {
  try {
    new mongoose.Types.ObjectId(s);
    return true;
  } catch {
    return false;
  }
};

const SORT_ALLOWLIST = new Set([
  "postedAt",
  "amount",
  "side",
  "accountCode",
  "dimensions.idCobrador",
  "dimensions.idCliente",
  "createdAt",
  // para FE
  "fromUserName",
  "toUserName",
]);


export async function listAdminLedgerEntries(req, res) {
  try {
    // ───────────────────────── Helpers locales ─────────────────────────
    const toInt = (v) => {
      if (v == null || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? Math.trunc(n) : undefined;
    };
    const toFloat = (v) => {
      if (v == null || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const toBool = (v, def = false) => {
      if (v == null || v === "") return def;
      const s = String(v).toLowerCase().trim();
      if (["1", "true", "yes", "y", "si"].includes(s)) return true;
      if (["0", "false", "no", "n"].includes(s)) return false;
      return def;
    };
    const isObjectIdLike = (v) =>
      typeof v === "string" && /^[a-fA-F0-9]{24}$/.test(v);

    const SORT_ALLOWLIST = new Set([
      "postedAt",
      "createdAt",
      "amount",
      "currency",
      "accountCode",
      "side",
      "kind",
    ]);

    // ───────────────────────── Query params ─────────────────────────
    const {
      q = "",
      dateFrom,
      dateTo,
      side,
      account,
      accountCode,
      currency,
      idCobrador,
      idCliente,
      minAmount,
      maxAmount,
      method,
      status,
      userId, // actor (userId del asiento)
      includePayment = "0",
      sortBy = "postedAt",
      sortDir = "desc",
      page = 1,
      pageSize = 25,
      limit,
    } = req.query;

    const _page = Math.max(Number(page) || 1, 1);
    const _limit = Math.min(Number(pageSize ?? limit ?? 25) || 25, 200);
    const _skip = (_page - 1) * _limit;

    const includePaymentFlag = toBool(includePayment, false);
    const needPaymentJoin = includePaymentFlag || !!method || !!status;

    const _sortDir = String(sortDir).toLowerCase() === "asc" ? 1 : -1;
    const _sortBy = SORT_ALLOWLIST.has(sortBy) ? sortBy : "postedAt";

    // ───────────────────────── Match base ─────────────────────────
    const matchAnd = [];

    // fechas
    if (dateFrom) {
      const d = new Date(dateFrom);
      if (!Number.isNaN(d.getTime())) matchAnd.push({ postedAt: { $gte: d } });
    }
    if (dateTo) {
      const e = new Date(dateTo);
      if (!Number.isNaN(e.getTime())) {
        if (
          e.getHours() + e.getMinutes() + e.getSeconds() + e.getMilliseconds() ===
          0
        ) {
          e.setHours(23, 59, 59, 999);
        }
        matchAnd.push({ postedAt: { $lte: e } });
      }
    }

    if (side === "debit" || side === "credit") matchAnd.push({ side });

    const _accountCode = accountCode || account;
    if (_accountCode) matchAnd.push({ accountCode: _accountCode });

    if (currency) matchAnd.push({ currency });

    // dims siguen siendo filtros válidos (pero NO se usan para inferir from/to)
    const _idCob = toInt(idCobrador);
    if (Number.isFinite(_idCob)) matchAnd.push({ "dimensions.idCobrador": _idCob });

    const _idCli = toInt(idCliente);
    if (Number.isFinite(_idCli)) matchAnd.push({ "dimensions.idCliente": _idCli });

    const _min = toFloat(minAmount);
    const _max = toFloat(maxAmount);
    if (_min !== undefined || _max !== undefined) {
      const amountFilter = {};
      if (_min !== undefined) amountFilter.$gte = _min;
      if (_max !== undefined) amountFilter.$lte = _max;
      matchAnd.push({ amount: amountFilter });
    }

    if (userId && isObjectIdLike(String(userId))) {
      matchAnd.push({ userId: new mongoose.Types.ObjectId(String(userId)) });
    }

    // ⛔️ Seguridad por rol (tu regla)
    const viewerRole = String(req.user?.role || "").trim();
    if (viewerRole === "admin") {
      matchAnd.push({
        $nor: [
          { $and: [{ accountCode: "CAJA_GRANDE" }, { side: "credit" }] },
          { accountCode: "CAJA_SUPERADMIN" },
        ],
      });
    }

    const baseMatch = matchAnd.length ? { $and: matchAnd } : {};

    // ───────────────────────── Pipeline ─────────────────────────
    const pipeline = [];
    if (Object.keys(baseMatch).length) pipeline.push({ $match: baseMatch });

    // Join payments solo si hace falta
    if (needPaymentJoin) {
      const payPipeline = [
        {
          $project: {
            _id: 1,
            method: 1,
            status: 1,
            currency: 1,
            amount: 1,
            postedAt: 1,
            createdAt: 1,
          },
        },
      ];
      if (method) payPipeline.unshift({ $match: { method: String(method) } });
      if (status) payPipeline.unshift({ $match: { status: String(status) } });

      pipeline.push({
        $lookup: {
          from: Payment.collection.name,
          localField: "paymentId",
          foreignField: "_id",
          as: "payment",
          pipeline: payPipeline,
        },
      });

      if (method || status) {
        pipeline.push({ $match: { $expr: { $gt: [{ $size: "$payment" }, 0] } } });
      }
    }

    // Búsqueda
    const hasQ = String(q || "").trim().length > 0;
    const qTrim = String(q || "").trim();
    const qNum = toInt(qTrim);

    // Si q es numérico, no hace falta lookup
    if (hasQ && Number.isFinite(qNum) && qTrim === String(qNum)) {
      pipeline.push({
        $match: {
          $or: [
            { "dimensions.idCliente": qNum },
            { "dimensions.idCobrador": qNum },
            { amount: qNum },
          ],
        },
      });
    }

    // Si q es texto, para buscar por nombres necesitamos lookup de from/to/actor
    const needsNameSearch =
      hasQ && !(Number.isFinite(qNum) && qTrim === String(qNum));

    if (needsNameSearch) {
      pipeline.push(
        {
          $lookup: {
            from: User.collection.name,
            localField: "fromUserId",
            foreignField: "_id",
            as: "fromUser",
            pipeline: [{ $project: { _id: 1, name: 1, email: 1, role: 1, idCobrador: 1 } }],
          },
        },
        {
          $lookup: {
            from: User.collection.name,
            localField: "toUserId",
            foreignField: "_id",
            as: "toUser",
            pipeline: [{ $project: { _id: 1, name: 1, email: 1, role: 1, idCobrador: 1 } }],
          },
        },
        {
          $lookup: {
            from: User.collection.name,
            localField: "userId",
            foreignField: "_id",
            as: "actorUser",
            pipeline: [{ $project: { _id: 1, name: 1, email: 1, role: 1, idCobrador: 1 } }],
          },
        },
        {
          $addFields: {
            fromUserName: { $ifNull: [{ $first: "$fromUser.name" }, null] },
            toUserName: { $ifNull: [{ $first: "$toUser.name" }, null] },
            actorUserName: { $ifNull: [{ $first: "$actorUser.name" }, null] },
          },
        }
      );

      const re = new RegExp(qTrim.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      pipeline.push({
        $match: {
          $or: [
            { accountCode: re },
            { currency: re },
            { side: re },
            { kind: re },
            { fromAccountCode: re },
            { toAccountCode: re },
            { fromUserName: re },
            { toUserName: re },
            { actorUserName: re },
          ],
        },
      });
    } else if (hasQ && !(Number.isFinite(qNum) && qTrim === String(qNum))) {
      // texto pero sin name search (no debería entrar acá, pero por seguridad)
      const re = new RegExp(qTrim.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      pipeline.push({
        $match: {
          $or: [
            { accountCode: re },
            { currency: re },
            { side: re },
            { kind: re },
            { fromAccountCode: re },
            { toAccountCode: re },
          ],
        },
      });
    }

    // ───────────────────────── Facet (items/total/stats) ─────────────────────────
    const facet = {
      items: [
        { $sort: { [_sortBy]: _sortDir, _id: -1 } },
        { $skip: _skip },
        { $limit: _limit },
      ],
      total: [{ $count: "total" }],
      statsByCurrency: [
        {
          $group: {
            _id: "$currency",
            lines: { $sum: 1 },
            debit: { $sum: { $cond: [{ $eq: ["$side", "debit"] }, "$amount", 0] } },
            credit: { $sum: { $cond: [{ $eq: ["$side", "credit"] }, "$amount", 0] } },
          },
        },
        {
          $project: {
            _id: 0,
            currency: "$_id",
            lines: 1,
            debit: 1,
            credit: 1,
            net: { $subtract: ["$credit", "$debit"] },
          },
        },
        { $sort: { currency: 1 } },
      ],
    };

    // Si NO hicimos lookup por q texto, lo hacemos SOLO en items para devolver nombres
    if (!needsNameSearch) {
      facet.items.push(
        {
          $lookup: {
            from: User.collection.name,
            localField: "fromUserId",
            foreignField: "_id",
            as: "fromUser",
            pipeline: [{ $project: { _id: 1, name: 1, email: 1, role: 1, idCobrador: 1 } }],
          },
        },
        {
          $lookup: {
            from: User.collection.name,
            localField: "toUserId",
            foreignField: "_id",
            as: "toUser",
            pipeline: [{ $project: { _id: 1, name: 1, email: 1, role: 1, idCobrador: 1 } }],
          },
        },
        {
          $lookup: {
            from: User.collection.name,
            localField: "userId",
            foreignField: "_id",
            as: "actorUser",
            pipeline: [{ $project: { _id: 1, name: 1, email: 1, role: 1, idCobrador: 1 } }],
          },
        },
        {
          $addFields: {
            fromUserName: { $ifNull: [{ $first: "$fromUser.name" }, null] },
            toUserName: { $ifNull: [{ $first: "$toUser.name" }, null] },
          },
        }
      );
    }

    // Proyección final (solo nueva lógica)
    const finalProject = {
      _id: 1,
      paymentId: 1,
      kind: 1,

      userId: 1, // actor
      fromUserId: 1,
      toUserId: 1,

      fromAccountCode: 1,
      toAccountCode: 1,

      side: 1,
      accountCode: 1,
      amount: 1,
      currency: 1,
      postedAt: 1,
      createdAt: 1,

      dimensions: 1,

      fromUserName: 1,
      toUserName: 1,
    };

    if (needPaymentJoin) {
      if (includePaymentFlag) {
        finalProject.payment = {
          $cond: [{ $gt: [{ $size: "$payment" }, 0] }, { $first: "$payment" }, null],
        };
      } else {
        finalProject["payment.method"] = { $ifNull: [{ $first: "$payment.method" }, null] };
        finalProject["payment.status"] = { $ifNull: [{ $first: "$payment.status" }, null] };
      }
    }

    facet.items.push({ $project: finalProject });

    pipeline.push({ $facet: facet });

    const [out] = await LedgerEntry.aggregate(pipeline).allowDiskUse(true);

    const items = out?.items || [];
    const total = out?.total?.[0]?.total || 0;
    const statsArr = out?.statsByCurrency || [];

    const stats = {};
    for (const s of statsArr) {
      stats[s.currency || "-"] = {
        debit: s.debit || 0,
        credit: s.credit || 0,
        net: s.net || 0,
        lines: s.lines || 0,
      };
    }

    return res.json({
      ok: true,
      page: _page,
      pageSize: _limit,
      total,
      items,
      stats,
      statsByCurrency: statsArr,
    });
  } catch (err) {
    console.error("listAdminLedgerEntries error:", err);
    return res.status(500).json({
      ok: false,
      message: "Error al listar el libro mayor.",
      error: err?.message,
    });
  }
}








