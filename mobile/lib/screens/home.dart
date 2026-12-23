import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../main.dart';
import '../services/api.dart';
import 'admin.dart';

/// Persian digits with three-digit grouping.
String money(num v) {
  final s = v.abs().toStringAsFixed(0).replaceAllMapped(RegExp(r'\B(?=(\d{3})+$)'), (_) => ',');
  return (v < 0 ? '−' : '') + s.replaceAllMapped(RegExp(r'\d'), (m) => '۰۱۲۳۴۵۶۷۸۹'[int.parse(m[0]!)]);
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});
  @override
  State<HomeScreen> createState() => _HomeState();
}

class _HomeState extends State<HomeScreen> {
  late Future<List<Map<String, dynamic>>> data = load();

  Future<List<Map<String, dynamic>>> load() =>
      Future.wait(['/v1/me', '/v1/funds', '/v1/announcements', '/v1/calendar', '/v1/board'].map(Api.get));

  Future<void> refresh() async {
    final next = load();
    setState(() => data = next);
    await next;
  }

  Future<void> toggleTheme() async {
    final dark = themeMode.value != ThemeMode.dark;
    themeMode.value = dark ? ThemeMode.dark : ThemeMode.light;
    (await SharedPreferences.getInstance()).setBool('dark', dark);
  }

  Future<void> logout() async {
    Api.token = null;
    (await SharedPreferences.getInstance()).remove('token');
    if (mounted) Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => const LoginScreen()));
  }

  Widget page(String title, IconData icon, List<String> lines) => Card(
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Row(children: [Icon(icon), const SizedBox(width: 8), Text(title)]),
          const SizedBox(height: 12),
          for (final line in lines.isEmpty ? ['موردی نیست'] : lines) Text(line),
        ]),
      );

  @override
  Widget build(BuildContext context) => FutureBuilder(
        future: data,
        builder: (context, snap) {
          if (!snap.hasData) {
            return Scaffold(
              body: Center(
                child: snap.hasError
                    ? Column(mainAxisSize: MainAxisSize.min, children: [
                        Text('${snap.error}'),
                        TextButton(onPressed: refresh, child: const Text('تلاش دوباره')),
                        TextButton(onPressed: logout, child: const Text('خروج')),
                      ])
                    : const CircularProgressIndicator(),
              ),
            );
          }
          final [me, funds, news, calendar, board] = snap.data!;
          final units = me['units'] as List;
          return Scaffold(
            appBar: AppBar(
              leading: Center(child: CircleAvatar(child: Text(units.isEmpty ? '-' : '${units.first['number']}'))),
              title: Text('${me['name']}'),
              actions: [
                if (me['manager'] == true)
                  IconButton(
                    onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const AdminScreen())),
                    icon: const Icon(LucideIcons.keyRound),
                  ),
                IconButton(onPressed: toggleTheme, icon: const Icon(LucideIcons.sunMoon)),
                IconButton(onPressed: logout, icon: const Icon(LucideIcons.logOut)),
              ],
            ),
            body: RefreshIndicator(
              onRefresh: refresh,
              child: ListView(padding: const EdgeInsets.all(12), children: [
                if (me['must_change'] == true) const Card(child: Padding(padding: EdgeInsets.all(12), child: Text('بهتر است رمز اولیه را تغییر دهید.'))),
                SizedBox(
                  height: 180,
                  child: PageView(children: [
                    for (final f in funds['funds'] as List)
                      page(f['fund'] == 'owner' ? 'صندوق مالکانه' : 'صندوق جاری', LucideIcons.wallet, ['موجودی: ${money(f['balance'])} ریال']),
                    page('رویدادها', LucideIcons.calendar, [for (final e in calendar['events'] as List) '${e['title']}']),
                    page('پیام مدیران', LucideIcons.megaphone, [for (final a in news['announcements'] as List) '${a['title']}: ${a['body']}']),
                  ]),
                ),
                const Padding(padding: EdgeInsets.all(8), child: Text('تابلوی عمومی')),
                for (final m in board['messages'] as List)
                  Card(child: ListTile(title: Text('${m['body']}'), subtitle: Text('${m['name']}'))),
              ]),
            ),
          );
        },
      );
}
