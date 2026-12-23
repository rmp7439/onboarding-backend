import { prisma } from '../../config/prisma';

export class DashboardService {
  static async getDashboardStats() {
    // Business days follow IST, irrespective of the server's local timezone.
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const datePart = (type: string) => parts.find(part => part.type === type)!.value;
    const startOfToday = new Date(`${datePart("year")}-${datePart("month")}-${datePart("day")}T00:00:00+05:30`);
    const startOfTomorrow = new Date(startOfToday.getTime() + 24 * 60 * 60 * 1000);

    // Execute queries concurrently for maximum efficiency
    const [
      total,
      pending,
      approved,
      rejected,
      todayRegistrations,
      recentEmployees
    ] = await Promise.all([
      prisma.employee.count(),
      prisma.employee.count({ where: { status: 'PENDING' } }),
      prisma.employee.count({ where: { status: 'APPROVED' } }),
      prisma.employee.count({ where: { status: 'REJECTED' } }),
      prisma.employee.count({ where: { uploadedAt: { gte: startOfToday, lt: startOfTomorrow } } }),
      prisma.employee.findMany({
        take: 5,
        orderBy: { uploadedAt: 'desc' },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          surname: true,
          mobile: true,
          status: true,
          joiningDate: true,
          unit: true // Ensure unit is retrieved
        }
      })
    ]);

    return {
      stats: { total, pending, approved, rejected, todayRegistrations },
      recentEmployees
    };
  }
}