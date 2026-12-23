import 'dart:math';
import 'package:flutter/material.dart';
import 'package:shamsi_date/shamsi_date.dart';
import '../services/api.dart';
import '../widgets/date_picker.dart';
import 'home.dart';

const statusNames = {'pending': 'در انتظار تأیید', 'approved': 'تأیید شده', 'rejected': 'رد شده', 'cancelled': 'لغو شده'};
const fundNames = {'current': 'شارژ ماهیانه', 'owner': 'شارژ مالکانه'};

String jalali(String iso) {
  final j = Jalali.fromDateTime(DateTime.parse(iso));
  return '${j.year}/${j.month}/${j.day}';
}

String latin(String s) => s.replaceAllMapped(RegExp('[۰-۹٠-٩]'), (m) => '${m[0]!.codeUnitAt(0) & 15}');

class FinanceScreen extends StatefulWidget {
  const FinanceScreen({super.key});
  @override
  State<FinanceScreen> createState() => _FinanceState();
}

class _FinanceState extends State<FinanceScreen> {
  List<Map<String, dynamic>>? data;
  String? error, target, billId;
  Jalali paid = Jalali.now();
  final amount = TextEditingController(), code = TextEditingController();
  String requestId = newId(); // reused on retry, so one payment is never sent twice
  bool busy = false;

  static String newId() => '${DateTime.now().microsecondsSinceEpoch}-${Random.secure().nextInt(1 << 32)}';

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final res = await Future.wait(['/v1/me', '/v1/bills', '/v1/payments'].map(Api.get));
      if (mounted) setState(() { data = res; error = null; });
    } catch (e) {
      if (mounted) setState(() => error = '$e');
    }
  }

  void toast(String text) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

  Future<void> submit() async {
    final value = int.tryParse(latin(amount.text).replaceAll(RegExp('[,٬ ]'), ''));
    if (target == null || value == null || value <= 0 || code.text.trim().isEmpty) {
      return toast('نوع شارژ، مبلغ و کد پیگیری الزامی است');
    }
    final [unit, fund] = target!.split('|');
    setState(() => busy = true);
    try {
      await Api.post('/v1/payments', {
        'id': requestId, 'unit_id': unit, 'fund': fund, 'bill_id': billId, 'amount': value,
        'tracking_code': code.text.trim(), 'paid_date': paid.toDateTime().toIso8601String().substring(0, 10),
      });
      requestId = newId();
      billId = null;
      amount.clear();
      code.clear();
      if (mounted) toast('ثبت شد؛ در انتظار تأیید');
      await load();
    } catch (e) {
      if (mounted) toast('$e');
    }
    if (mounted) setState(() => busy = false);
  }

  @override
  Widget build(BuildContext context) {
    if (data == null) {
      return Scaffold(body: Center(child: error == null
          ? const CircularProgressIndicator()
          : TextButton(onPressed: load, child: Text('$error — تلاش دوباره'))));
    }
    final [me, bills, payments] = data!;
    final open = (bills['bills'] as List).where((b) => b['remaining'] > 0).toList();
    final debt = open.fold<num>(0, (sum, b) => sum + b['remaining']);
    return Scaffold(
      appBar: AppBar(title: const Text('مالی')),
      body: ListView(padding: const EdgeInsets.all(12), children: [
        Card(child: ListTile(title: Text('مجموع بدهی: ${money(debt)} ریال'), subtitle: Text('${money(open.length)} دوره'))),
        for (final c in bills['credit'] as List)
          if (c['credit'] > 0) Text('اعتبار ${fundNames[c['fund']]}: ${money(c['credit'])} ریال'),
        for (final b in open)
          Card(child: ListTile(
            title: Text('${fundNames[b['fund']]} · واحد ${b['unit']} · ${money(b['remaining'])} ریال'),
            subtitle: Text('سررسید ${jalali(b['due_date'])}'),
            trailing: TextButton(
              child: const Text('پرداخت'),
              onPressed: () => setState(() {
                target = '${b['unit_id']}|${b['fund']}';
                billId = b['id'];
                amount.text = '${b['remaining']}';
              }),
            ),
          )),
        const SizedBox(height: 16),
        const Text('ثبت پرداخت (مبلغ آزاد ابتدا قدیمی‌ترین بدهی را تسویه می‌کند)'),
        DropdownButton<String>(
          isExpanded: true,
          value: target,
          hint: const Text('واحد و نوع شارژ'),
          items: [
            for (final u in me['units'] as List)
              for (final fund in [if (u['tenant'] == 1) 'current', if (u['owner'] == 1) 'owner'])
                DropdownMenuItem(value: '${u['id']}|$fund', child: Text('واحد ${u['number']} · ${fundNames[fund]}')),
          ],
          onChanged: (v) => setState(() { target = v; billId = null; }),
        ),
        TextField(controller: amount, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'مبلغ (ریال)')),
        TextField(controller: code, decoration: const InputDecoration(labelText: 'کد پیگیری بانکی')),
        TextButton(
          onPressed: () async {
            final d = await pickJalali(context, paid);
            if (d != null) setState(() => paid = d);
          },
          child: Text('تاریخ پرداخت: ${paid.year}/${paid.month}/${paid.day}'),
        ),
        FilledButton(onPressed: busy ? null : submit, child: const Text('ثبت')),
        const SizedBox(height: 16),
        const Text('سوابق پرداخت'),
        for (final p in payments['payments'] as List)
          Card(child: ListTile(
            title: Text('${money(p['amount'])} ریال · ${fundNames[p['fund']]}'),
            subtitle: Text('${jalali(p['paid_date'])} · ${statusNames[p['status']]}${p['reason'] == null ? '' : ' — ${p['reason']}'}'),
          )),
      ]),
    );
  }
}
