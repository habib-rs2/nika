import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../services/api.dart';
import 'admin.dart';
import 'finance.dart';
import 'home.dart';

const _ticketStatus = {'open': 'باز', 'accepted': 'پذیرفته شد', 'in_progress': 'در حال انجام', 'done': 'انجام شد', 'closed': 'بسته شد', 'rejected': 'رد شد'};
const _next = {'open': 'accepted', 'accepted': 'in_progress', 'in_progress': 'done'};
const _expenseStatus = {'requested': 'در انتظار مدیر مالی', 'finance_ok': 'در انتظار رئیس هیأت مدیره', 'final': 'تأیید نهایی', 'finance_rejected': 'رد مدیر مالی', 'chair_rejected': 'رد رئیس'};
const _priority = {'عادی': 'عادی', 'فوری': 'فوری'};

Map<String, String> _same(List<String> items) => {for (final i in items) i: i};

/// One list screen for both tickets and expenses.
class WorkScreen extends StatefulWidget {
  final bool expenses;
  const WorkScreen({super.key, this.expenses = false});
  @override
  State<WorkScreen> createState() => _WorkState();
}

class _WorkState extends State<WorkScreen> {
  String get path => widget.expenses ? '/v1/expenses' : '/v1/tickets';
  late Future<List<Map<String, dynamic>>> data = load();

  Future<List<Map<String, dynamic>>> load() => Future.wait([
        Api.get(path),
        Api.get('/v1/me'),
        // Only managers may call /v1/admin; others simply have no permissions.
        Api.get('/v1/admin').catchError((_) => <String, dynamic>{'permissions': []}),
      ]);

  void reload() => setState(() => data = load());

  Future<void> send(String url, Map body) async {
    try {
      await Api.post(url, body);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
    if (mounted) reload();
  }

  Future<void> reject(String url) async {
    var reason = '';
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('دلیل رد'),
        content: TextField(onChanged: (v) => reason = v),
        actions: [TextButton(onPressed: () => Navigator.pop(c, true), child: const Text('ثبت رد'))],
      ),
    );
    if (ok == true && reason.trim().isNotEmpty) await send(url, {'reason': reason.trim()});
  }

  Widget button(String label, VoidCallback onPressed) => TextButton(onPressed: onPressed, child: Text(label));

  List<Widget> actions(Map item, Set can, String myId) {
    final url = '$path/${item['id']}';
    if (widget.expenses) {
      final step = {'requested': 'finance', 'finance_ok': 'final'}[item['status']];
      if (step == null || !can.contains('expense.$step')) return [];
      return [button('تأیید', () => send('$url/$step/approve', {})), button('رد', () => reject('$url/$step/reject'))];
    }
    final next = _next[item['status']];
    return [
      if (next != null && can.contains('ticket.manage')) ...[
        button(_ticketStatus[next]!, () => send('$url/status', {'status': next})),
        button('رد', () => send('$url/status', {'status': 'rejected'})),
      ],
      if (item['status'] == 'done' && item['user_id'] == myId) button('بستن', () => send('$url/status', {'status': 'closed'})),
    ];
  }

  FormScreen form(List units) => widget.expenses
      ? FormScreen('ثبت هزینه', path, [
          const Field('fund', 'صندوق', options: fundNames),
          Field('category', 'دسته‌بندی', options: _same(['قبوض جاری', 'حقوق و دستمزد', 'نظافت و نگهداری', 'تعمیرات و تأسیسات', 'سایر'])),
          const Field('title', 'عنوان'),
          const Field('description', 'شرح'),
          const Field('priority', 'اولویت', options: _priority),
          const Field('amount', 'مبلغ (ریال)', number: true, numeric: true),
          const Field('expense_date', 'تاریخ هزینه', date: true),
          const Field('invoice_no', 'شماره فاکتور (اختیاری)'),
        ])
      : FormScreen('ثبت درخواست', path, [
          Field('category', 'دسته‌بندی', options: _same(['تعمیرات', 'نظافت و بهداشت', 'امنیت', 'شکایات', 'پیشنهادات', 'سوالات', 'درخواست‌های اداری', 'سایر'])),
          Field('unit_id', 'واحد', options: {for (final u in units) '${u['id']}': 'واحد ${u['number']}'}),
          const Field('priority', 'اولویت', options: _priority),
          const Field('title', 'عنوان'),
          const Field('body', 'توضیح'),
        ]);

  @override
  Widget build(BuildContext context) => FutureBuilder(
        future: data,
        builder: (context, snap) {
          final ready = snap.hasData && snap.connectionState == ConnectionState.done;
          final can = ready ? (snap.data![2]['permissions'] as List).toSet() : <dynamic>{};
          final units = ready ? snap.data![1]['units'] as List : [];
          final mayAdd = ready && (widget.expenses ? can.contains('expense.create') : units.isNotEmpty);
          return Scaffold(
            appBar: AppBar(title: Text(widget.expenses ? 'هزینه‌ها' : 'درخواست‌ها')),
            floatingActionButton: mayAdd
                ? FloatingActionButton(
                    onPressed: () async {
                      await Navigator.push(context, MaterialPageRoute(builder: (_) => form(units)));
                      if (mounted) reload();
                    },
                    child: const Icon(LucideIcons.plus),
                  )
                : null,
            body: snap.hasError
                ? Center(child: Text('${snap.error}'))
                : !ready
                    ? const Center(child: CircularProgressIndicator())
                    : ListView(children: [
                        for (final item in snap.data![0][widget.expenses ? 'expenses' : 'tickets'] as List)
                          Card(child: Column(children: [
                            ListTile(
                              title: Text('${item['title']}${widget.expenses ? ' · ${money(item['amount'])} ریال' : ''}'),
                              subtitle: Text([
                                (widget.expenses ? _expenseStatus : _ticketStatus)[item['status']],
                                item['priority'],
                                if (item['reason'] != null) item['reason'],
                              ].join(' · ')),
                            ),
                            OverflowBar(children: actions(item, can, '${snap.data![1]['id']}')),
                          ])),
                      ]),
          );
        },
      );
}
