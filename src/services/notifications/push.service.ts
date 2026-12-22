import { externalDeliveryAllowed } from '../../config/runtimeIsolation';
import { prisma } from '../../config/prisma';
import { logger } from '../../utils/logger';

const { Expo } = require('expo-server-sdk');
const expo = new Expo();

export class PushService {
  static async sendNotification(userId: string, title: string, body: string, data: any, type: string, employeeId?: string) {
    try {
      logger.info(`Preparing push notification for user ${userId} (Type: ${type})`);

      const notification = await prisma.notification.create({
        data: { userId, employeeId, type, title, body, data: data || {} }
      });

      if (!externalDeliveryAllowed()) {
        logger.info("External push suppressed outside production.");
        return;
      }
      const tokens = await prisma.userPushToken.findMany({
        where: { userId, active: true }
      });

      logger.info(`Push target user ${userId} has ${tokens.length} active token(s)`);

      if (!tokens.length) {
        logger.info(`Skipping push notification: no active tokens for user ${userId}`);
        return;
      }

      const messages: any[] = [];
      for (const pushToken of tokens) {
        if (!Expo.isExpoPushToken(pushToken.token)) {
          await prisma.userPushToken.update({ where: { id: pushToken.id }, data: { active: false } });
          continue;
        }
        messages.push({
          to: pushToken.token,
          sound: 'default',
          title,
          body,
          data: { ...data, notificationId: notification.id },
          badge: 1
        });
      }

      logger.info(`Dispatching ${messages.length} push notification(s) via Expo`);

      const chunks = expo.chunkPushNotifications(messages);
      for (const chunk of chunks) {
        try {
          const ticketChunk = await expo.sendPushNotificationsAsync(chunk);
          logger.info(`Expo push response received. Processed ${ticketChunk.length} tickets.`);
          
          ticketChunk.forEach(async (ticket: any, index: number) => {
            if (ticket.status === 'error') {
              logger.warn(`Push delivery error: ${ticket.details?.error || ticket.message}`);
              if (ticket.details?.error === 'DeviceNotRegistered') {
                const badToken = chunk[index].to as string;
                await prisma.userPushToken.updateMany({ where: { token: badToken }, data: { active: false } });
              }
            }
          });
        } catch (error: any) {
          logger.error(`Error sending push chunk: ${error.message}`);
        }
      }
    } catch (error: any) {
      logger.error(`Failed to process push notification pipeline: ${error.message}`);
    }
  }
}