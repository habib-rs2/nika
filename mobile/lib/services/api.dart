import 'dart:convert';
import 'package:http/http.dart' as http;

class Api {
  static const base = String.fromEnvironment('API_URL');
  static String? token;

  static Map<String, String> get _headers =>
      {'content-type': 'application/json', if (token != null) 'authorization': 'Bearer $token'};

  static Future<Map<String, dynamic>> get(String path) async =>
      _read(await http.get(Uri.parse('$base$path'), headers: _headers));

  static Future<Map<String, dynamic>> post(String path, Map body) async =>
      _read(await http.post(Uri.parse('$base$path'), headers: _headers, body: jsonEncode(body)));

  static Map<String, dynamic> _read(http.Response r) {
    final data = jsonDecode(utf8.decode(r.bodyBytes)) as Map<String, dynamic>;
    if (r.statusCode >= 400) throw data['error'] ?? 'خطا';
    return data;
  }
}
