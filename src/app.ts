import express, { Application } from "express";
import helmet from "helmet";
import cors from "cors";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import apiRouter from "./routes/index";
import { errorHandler } from "./middleware/error.middleware";
import { env } from "./config/env";

const app: Application = express();

// Enable trust proxy BEFORE initializing express-rate-limit
// Render sits behind a reverse proxy; setting this to 1 trusts the immediate upstream proxy
app.set("trust proxy", 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);

// Update express.json to preserve the raw body for QStash signature verification
app.use(
  express.json({
    limit: "10kb",
    verify: (req: any, res, buf) => {
      req.rawBody = buf.toString("utf8");
    },
  }),
);

app.use(express.urlencoded({ extended: true, limit: "10kb" }));
app.use(
  cors({
    origin: env.CORS_ORIGIN,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    credentials: true,
  }),
);
app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: {
    success: false,
    error: "Too many requests, please try again later.",
  },
});
app.use("/api", limiter);
app.use("/api", apiRouter);
app.use(errorHandler);

export default app;