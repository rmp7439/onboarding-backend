import { prisma } from '../../config/prisma';
import { logger } from '../../utils/logger';

// Use require for the runtime import to resolve ts(1479)
// Removed the ESM type import to resolve ts(1541)
const { Expo } = require('expo-server-sdk');

const expo = new Expo();

export class PushService {
  static async sendNotification(userId: string, title: string, body: string, data: any, type: string, employeeId?: string) {
    try {
      const notification = await prisma.notification.create({
        data: { userId, employeeId, type, title, body, data: data || {} }
      });

      const tokens = await prisma.userPushToken.findMany({
        where: { userId, active: true }
      });

      if (!tokens.length) return;

      // Omit the explicit ExpoPushMessage type to bypass the ESM import error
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

      const chunks = expo.chunkPushNotifications(messages);
      for (const chunk of chunks) {
        try {
          const ticketChunk = await expo.sendPushNotificationsAsync(chunk);
          ticketChunk.forEach(async (ticket: any, index: number) => {
            if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
               const badToken = chunk[index].to as string;
               await prisma.userPushToken.updateMany({ where: { token: badToken }, data: { active: false } });
            }
          });
        } catch (error) {
          logger.error('Error sending push chunk', error);
        }
      }
    } catch (error) {
      logger.error('Failed to process push notification', error);
    }
  }
}