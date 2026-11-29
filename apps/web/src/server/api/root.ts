import { activityRouter } from "@/server/api/routers/activity";
import { attachmentRouter } from "@/server/api/routers/attachment";
import { boardRouter } from "@/server/api/routers/board";
import { checklistRouter } from "@/server/api/routers/checklist";
import { columnRouter } from "@/server/api/routers/column";
import { commentRouter } from "@/server/api/routers/comment";
import { deviceRouter } from "@/server/api/routers/device";
import { digestRouter } from "@/server/api/routers/digest";
import { documentRouter } from "@/server/api/routers/document";
import { focusRouter } from "@/server/api/routers/focus";
import { labelRouter } from "@/server/api/routers/label";
import { linkRouter } from "@/server/api/routers/link";
import { mediaRouter } from "@/server/api/routers/media";
import { milestoneRouter } from "@/server/api/routers/milestone";
import { notificationRouter } from "@/server/api/routers/notification";
import { projectRouter } from "@/server/api/routers/project";
import { realtimeRouter } from "@/server/api/routers/realtime";
import { shareRouter } from "@/server/api/routers/share";
import { taskRouter } from "@/server/api/routers/task";
import { todayRouter } from "@/server/api/routers/today";
import { userRouter } from "@/server/api/routers/user";
import {
  createCallerFactory,
  createTRPCRouter,
  publicProcedure,
} from "@/server/api/trpc";

export const appRouter = createTRPCRouter({
  health: publicProcedure.query(() => ({ ok: true })),
  project: projectRouter,
  board: boardRouter,
  column: columnRouter,
  task: taskRouter,
  label: labelRouter,
  milestone: milestoneRouter,
  checklist: checklistRouter,
  attachment: attachmentRouter,
  comment: commentRouter,
  digest: digestRouter,
  document: documentRouter,
  share: shareRouter,
  activity: activityRouter,
  realtime: realtimeRouter,
  user: userRouter,
  today: todayRouter,
  notification: notificationRouter,
  device: deviceRouter,
  focus: focusRouter,
  link: linkRouter,
  media: mediaRouter,
});

export type AppRouter = typeof appRouter;

export const createCaller = createCallerFactory(appRouter);
