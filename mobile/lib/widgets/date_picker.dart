import 'package:flutter/material.dart';
import 'package:shamsi_date/shamsi_date.dart';

const _months = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];

/// Shamsi month-grid dialog.
Future<Jalali?> pickJalali(BuildContext context, Jalali initial) {
  var month = Jalali(initial.year, initial.month, 1);
  return showDialog<Jalali>(
    context: context,
    builder: (context) => StatefulBuilder(builder: (context, setState) {
      void move(int by) => setState(() => month = month.addMonths(by));
      return AlertDialog(
        title: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
          TextButton(onPressed: () => move(-1), child: const Text('قبل')),
          Text('${_months[month.month - 1]} ${month.year}', style: const TextStyle(fontSize: 16)),
          TextButton(onPressed: () => move(1), child: const Text('بعد')),
        ]),
        content: SizedBox(
          width: 300,
          height: 260,
          child: GridView.count(crossAxisCount: 7, children: [
            for (var i = 1; i < month.weekDay; i++) const SizedBox(), // week starts on Saturday
            for (var d = 1; d <= month.monthLength; d++)
              InkWell(onTap: () => Navigator.pop(context, Jalali(month.year, month.month, d)), child: Center(child: Text('$d'))),
          ]),
        ),
      );
    }),
  );
}
