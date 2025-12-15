// src/models/ledgerEntry.model.js
import mongoose from "mongoose";

const SIDES = ["debit", "credit"];

const LedgerEntrySchema = new mongoose.Schema(
  {
    paymentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "payments",
      required: true,
      index: true,
    },

    // quién ejecutó/creó el asiento (actor del evento)
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "userMemorial",
      required: true,
      index: true,
    },

    // ✅ NUEVO: dirección lógica (para listados, sin hardcode)
    // from/to son "contrapartes" del movimiento (si aplica)
    fromUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "userMemorial",
      default: null,
      index: true,
    },
    toUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "userMemorial",
      default: null,
      index: true,
    },

    // ✅ (opcional pero MUY útil) de dónde → hacia dónde (cuentas lógicas)
    fromAccountCode: { type: String, default: null, index: true },
    toAccountCode: { type: String, default: null, index: true },

    // Tipo lógico del movimiento (ej: "payment", "commission_payout", "transfer", "ARQUEO_MANUAL")
    kind: { type: String, index: true },

    side: { type: String, enum: SIDES, required: true },
    accountCode: { type: String, required: true, index: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "ARS" },
    postedAt: { type: Date, default: () => new Date(), index: true },

    // Dimensiones analíticas / operativas
    // ✅ IMPORTANTE: declararlas para que NO se pierdan
    dimensions: {
      // analytics
      idCobrador: { type: Number, index: true, default: null },
      idCliente: { type: Number, index: true, default: null },
      plan: { type: String, default: null },
      canal: { type: String, default: null },

      // operativas
      performedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "userMemorial",
        default: null,
        index: true,
      },
      note: { type: String, default: "" },
      dateFrom: { type: String, default: null }, // si guardás YYYY-MM-DD
      dateTo: { type: String, default: null },

      idemKey: { type: String, default: null, index: true },

      // ✅ compat si ya tenías nombres alternativos viejos
      cobradorId: { type: String, default: null },
    },
  },
  { timestamps: true, versionKey: false }
);

// Índices útiles
LedgerEntrySchema.index({ accountCode: 1, postedAt: -1 });
LedgerEntrySchema.index({ userId: 1, postedAt: -1 });
LedgerEntrySchema.index({ userId: 1, currency: 1, postedAt: -1 });
LedgerEntrySchema.index({ "dimensions.idCobrador": 1, postedAt: -1 });

// ✅ Para direction queries
LedgerEntrySchema.index({ fromUserId: 1, postedAt: -1 });
LedgerEntrySchema.index({ toUserId: 1, postedAt: -1 });
LedgerEntrySchema.index({ fromAccountCode: 1, postedAt: -1 });
LedgerEntrySchema.index({ toAccountCode: 1, postedAt: -1 });

// ✅ Idempotencia (si la usás fuerte)
LedgerEntrySchema.index({ "dimensions.idemKey": 1 });

export default mongoose.model("ledgerentries", LedgerEntrySchema);
