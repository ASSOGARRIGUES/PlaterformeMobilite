from django.core import management

def dbBackup():
    try:
        management.call_command('dbbackup', clean=True)  # supprime les plus anciennes, après une sauvegarde réussie
    except Exception as e:
        print(e)
        print("Error in dbBackup")